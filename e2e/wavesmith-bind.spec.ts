/**
 * wavesmith start on a production build serves 127.0.0.1 and not every interface.
 * wavesmith status sees that copy, and wavesmith stop ends it, also from a
 * shell in another time zone and when only the app is left.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { parsePid } from "../cli/pid.ts";
import { addressesOnPort, parseLsof, parseProcNet } from "../cli/ports.ts";

const root = path.resolve(__dirname, "..");

function listeners(port: number): string[] {
  if (!fs.existsSync("/proc/net/tcp")) {
    // macOS. lsof prints * for a socket open on every interface.
    const lsof = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    return addressesOnPort(parseLsof(lsof.stdout), port);
  }
  const v4 = parseProcNet(fs.readFileSync("/proc/net/tcp", "utf8"), "v4");
  const v6 = fs.existsSync("/proc/net/tcp6") ? parseProcNet(fs.readFileSync("/proc/net/tcp6", "utf8"), "v6") : [];
  return addressesOnPort([...v4, ...v6], port);
}

interface Copy {
  /** Run a wavesmith command from a shell in another time zone. */
  wavesmith(command: string): string;
  supervisorPid: number;
  appPid: number;
}

/** Start a real copy in New York, hand it to the check, and leave nothing running. */
async function withCopy(check: (copy: Copy) => Promise<void>): Promise<void> {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-state-"));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-data-"));
  const env = {
    ...process.env,
    MOCK_ENGINE: "1",
    DATA_DIR: data,
    WAVESMITH_STATE_DIR: state,
    WAVESMITH_ROOT: root,
    PORT: "3000",
    HOSTNAME: "127.0.0.1",
    WAVESMITH_NO_OPEN: "1",
    TZ: "America/New_York",
  };
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "cli/main.ts", "start", "--foreground", "--no-open"],
    { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  const wavesmith = (command: string) =>
    spawnSync(process.execPath, ["--experimental-strip-types", "cli/main.ts", command], {
      cwd: root,
      env: { ...env, TZ: "Asia/Tokyo" },
      encoding: "utf8",
    }).stdout;
  let appPid = 0;
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    log += chunk.toString();
  });
  try {
    const deadline = Date.now() + 45_000;
    let up = false;
    while (Date.now() < deadline) {
      try {
        const response = await fetch("http://127.0.0.1:3000/api/health");
        if (response.ok) {
          up = true;
          break;
        }
      } catch {
        // Still booting.
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    expect(up, log).toBe(true);
    const record = parsePid(fs.readFileSync(path.join(state, "wavesmith.pid"), "utf8"));
    appPid = record?.appPid ?? 0;
    expect(appPid).toBeGreaterThan(0);
    await check({ wavesmith, supervisorPid: record?.supervisorPid ?? 0, appPid });
  } finally {
    wavesmith("stop");
    if (appPid) {
      try {
        process.kill(-appPid, "SIGKILL");
      } catch {
        // Already stopped.
      }
    }
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        try {
          process.kill(child.pid, "SIGTERM");
        } catch {
          // Already stopped.
        }
      }
    }
    fs.rmSync(state, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  }
}

test("wavesmith start binds 127.0.0.1:3000 only", async () => {
  await withCopy(async ({ wavesmith }) => {
    const bound = listeners(3000);
    expect(bound).toContain("127.0.0.1");
    expect(bound).not.toContain("0.0.0.0");
    expect(bound).not.toContain("*");
    expect(bound).not.toContain("::");
    const page = await fetch("http://127.0.0.1:3000/");
    expect(page.ok).toBe(true);
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
    if (lan) {
      await expect(fetch(`http://${lan}:3000/api/health`, { signal: AbortSignal.timeout(1500) })).rejects.toThrow();
    }
    expect(wavesmith("status")).toContain("Wavesmith is running.");
    expect(wavesmith("stop")).toContain("Wavesmith stopped.");
    await expect.poll(() => listeners(3000), { timeout: 30_000 }).toEqual([]);
  });
});

test("wavesmith stop ends the app when its supervisor was killed", async () => {
  await withCopy(async ({ wavesmith, supervisorPid }) => {
    process.kill(supervisorPid, "SIGKILL");
    await expect.poll(() => wavesmith("status")).toContain("Only a part of Wavesmith is still running.");
    expect(listeners(3000)).toContain("127.0.0.1");
    expect(wavesmith("stop")).toContain("Wavesmith stopped.");
    await expect.poll(() => listeners(3000), { timeout: 30_000 }).toEqual([]);
  });
});
