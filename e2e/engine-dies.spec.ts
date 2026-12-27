/**
 * The production app with a music engine that dies while it loads its models.
 *
 * This needs the built app: only there does the queue meet an error made by
 * another copy of the same class (lib/error-name.ts). The unit tests have one
 * copy, and the server of the other browser tests runs in demo mode, so this
 * test starts `next start` itself, on the build that `pnpm test:e2e` made.
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

const root = path.resolve(__dirname, "..");
const APP = "http://127.0.0.1:3150";

/** Answers /health like a cold engine. On /v1/init it takes the request, then it is gone. */
async function startDoomedEngine(): Promise<{ url: string; asked: () => number; close: () => void }> {
  let asked = 0;
  const server = http.createServer((req, res) => {
    if (req.url === "/v1/init") {
      asked += 1;
      setTimeout(() => {
        server.close();
        server.closeAllConnections();
      }, 500);
      return;
    }
    const data = { models_initialized: false, llm_initialized: false, loaded_model: "acestep-v15-turbo", loaded_lm_model: null };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data, code: 200, error: null }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    asked: () => asked,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

test("the engine dies while loading: the built app says it is not running, in plain words", async ({ page }) => {
  expect(fs.existsSync(path.join(root, ".next", "BUILD_ID")), "run pnpm build first").toBe(true);
  const engine = await startDoomedEngine();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-dies-"));
  let app: ChildProcess | null = null;
  let log = "";
  try {
    app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3150"], {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        MOCK_ENGINE: "0",
        ENGINE_URL: engine.url,
        ENGINE_DIR: path.join(data, "no-engine-here"),
        DATA_DIR: data,
      },
    });
    for (const out of [app.stdout, app.stderr]) out?.on("data", (chunk: Buffer) => (log += chunk.toString()));
    const health = async () => (await page.request.get(`${APP}/api/health`).catch(() => null))?.ok() ?? false;
    await expect.poll(health, { timeout: 45_000, message: "the app did not start" }).toBe(true);
    expect((await (await page.request.get(`${APP}/api/health`)).json()) as object).toMatchObject({ mockEngine: false });

    const headers = { "x-wavesmith-request": "1", origin: APP };
    await page.request.patch(`${APP}/api/settings`, { headers, data: { onboardingComplete: true } });
    const placed = await page.request.post(`${APP}/api/generate`, {
      headers,
      data: { prompt: "piano", instrumental: true, durationS: 30, variations: 1 },
    });
    expect(placed.status(), log).toBe(202);

    await page.goto(APP);
    const failed = page.getByTestId("job-failed");
    await expect(failed).toContainText("The music engine is not running. On the computer, type wavesmith stop, then wavesmith start.");
    await expect(failed).not.toContainText("Engine unreachable");
    expect(engine.asked()).toBe(1);
  } finally {
    if (app?.pid) {
      try {
        process.kill(-app.pid, "SIGKILL");
      } catch {
        // It had ended by itself.
      }
    }
    engine.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});
