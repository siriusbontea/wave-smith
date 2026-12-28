/**
 * The Updates card through the real routes and the app's own way to the command. Only the wavesmith
 * command and the origin are stand-ins: the app runs from a folder with links to the built
 * files, and that folder has a script of its own in the command's place, and a git copy that nobody is asked for.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

const root = path.resolve(__dirname, "..");
const APP = "http://127.0.0.1:3151";

/** Writes down what it was asked, and does what the command does as far as the page can see it. */
const COMMAND = `#!/bin/bash
echo "$*" >> "$WAVESMITH_STATE_DIR/calls"
now() { date -u +%Y-%m-%dT%H:%M:%S.999Z; }
case "$*" in
  "update --check --json") echo '{"status":"newer","name":"newer","current":null,"latest":{"commit":"b","date":"2026-12-20"},"message":"A newer version is available, from 2026-12-20."}' ;;
  "update --background --no-open --json")
    echo "The update has started."
    printf '{"startedAt":"%s","finishedAt":"%s","from":null,"to":null,"status":"went-back","step":"going-back","name":"went-back-running","failed":"build","message":"The update did not work. The new version could not be built. Wavesmith is as it was before, and it is running again.\\\\nWhat went wrong is in the log: wavesmith logs","log":["Module not found: ./not-there"]}' "$(now)" "$(now)" > "$WAVESMITH_STATE_DIR/update.json" ;;
  *) exit 1 ;;
esac
`;

test("checks and updates through the real routes, with only the command and the origin replaced", async ({ page }) => {
  expect(fs.existsSync(path.join(root, ".next", "BUILD_ID")), "run pnpm build first").toBe(true);
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-routes-")));
  const copy = path.join(folder, "copy");
  const state = path.join(folder, "state");
  let app: ChildProcess | null = null;
  let log = "";
  try {
    fs.mkdirSync(path.join(copy, "scripts"), { recursive: true });
    fs.mkdirSync(state);
    for (const name of [".next", "node_modules", "db", "public", "lib", "package.json", "next.config.ts", "tsconfig.json"]) fs.symlinkSync(path.join(root, name), path.join(copy, name));
    fs.writeFileSync(path.join(copy, "scripts/wavesmith"), COMMAND, { mode: 0o755 });
    // The address has a password in it that is not written as it should be.
    const git = (...args: string[]) => expect(spawnSync("git", args, { cwd: copy }).status, args.join(" ")).toBe(0);
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "https://ada:p@ss/word@example.invalid/w.git");
    git("config", "branch.main.remote", "origin");
    app = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", "3151"], {
      cwd: copy,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        MOCK_ENGINE: "1",
        DATA_DIR: path.join(folder, "data"),
        WAVESMITH_STATE_DIR: state,
        WAVESMITH_STARTED_WITH: "PATH,HOME,WAVESMITH_STATE_DIR",
      },
    });
    for (const out of [app.stdout, app.stderr]) out?.on("data", (chunk: Buffer) => (log += chunk.toString()));
    await expect.poll(async () => (await page.request.get(`${APP}/api/health`).catch(() => null))?.ok() ?? false, { timeout: 45_000, message: "the app did not start" }).toBe(true);
    await page.request.patch(`${APP}/api/settings`, { headers: { "x-wavesmith-request": "1", origin: APP }, data: { onboardingComplete: true } });

    await page.goto(`${APP}/settings`);
    await expect(page.getByTestId("update-version"), log).toHaveText(/^Wavesmith \d/);
    await expect(page.getByTestId("update-asks")).toContainText("Asks the place this copy was installed from whether");
    expect(await (await page.request.get(`${APP}/api/update`)).text()).not.toMatch(/ada|ss\/word|example/);
    await page.getByTestId("update-check").click();
    await expect(page.getByTestId("update-offer")).toContainText("A newer version is available");
    await expect(page.getByTestId("update-dot")).toBeVisible();
    await page.getByTestId("update-start").click();
    await page.getByTestId("update-yes").click();
    await expect(page.getByTestId("update-outcome")).toContainText("Wavesmith is as it was before");
    await page.getByTestId("update-outcome").getByText("Details: what the wavesmith command said").click();
    await expect(page.getByTestId("update-log")).toHaveText("Module not found: ./not-there");
    expect(fs.readFileSync(path.join(state, "calls"), "utf8")).toBe("update --check --json\nupdate --background --no-open --json\n");
  } finally {
    if (app?.pid && app.exitCode === null) {
      const ended = new Promise((resolve) => app!.once("exit", resolve));
      process.kill(-app.pid, "SIGTERM");
      await ended;
    }
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
