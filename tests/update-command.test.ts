/**
 * How the app starts the wavesmith command. A small script stands in for it, in a folder of its own.
 * What is in between is the app's own code, so a wrong path, a lost argument or a command that
 * would end with the app shows here.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runWavesmith } from "@/lib/update/command";
import { checkForUpdates, startUpdate } from "@/lib/update/service";

let folder = "";
beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws-command-")));
  fs.mkdirSync(path.join(folder, "scripts"));
  vi.spyOn(process, "cwd").mockReturnValue(folder);
  vi.stubEnv("WAVESMITH_STATE_DIR", path.join(folder, "state"));
  vi.stubEnv("WAVESMITH_STARTED_WITH", "PATH,HOME,WAVESMITH_STATE_DIR");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(folder, { recursive: true, force: true });
});

/** What the script does. It writes down how it was called first. */
function standIn(body: string) {
  const text = `#!/bin/bash\nprintf '%s\\n' "$PWD" "$*" "\${NODE_ENV-none}" "$$" "$(ps -o pgid= -p $$ | tr -d ' ')" > "${folder}/called"\n${body}\n`;
  fs.writeFileSync(path.join(folder, "scripts/wavesmith"), text, { mode: 0o755 });
}
const called = () => fs.readFileSync(path.join(folder, "called"), "utf8").trim().split("\n");

it("starts the real program through the app: its place, its arguments, a group of its own, and its answer", async () => {
  standIn('echo "The update has started."');
  expect(await startUpdate()).toBeNull();
  const [where, args, mode, pid, group] = called();
  expect([where, args, mode]).toEqual([folder, "update --background --no-open --json", "none"]);
  // With the app's group, it would be ended together with the app.
  expect(group).toBe(pid);

  standIn(`echo '{"status":"newer","latest":{"commit":"b","date":"2026-12-27"},"message":"A newer version"}'`);
  expect(await checkForUpdates()).toMatchObject({ status: "newer", message: "A newer version" });
  expect(called()[1]).toBe("update --check --json");

  standIn("echo out; echo why >&2; exit 3");
  expect(await runWavesmith(["update"])).toEqual({ code: 3, stdout: "out\n", stderr: "why\n" });
  fs.rmSync(path.join(folder, "scripts/wavesmith"));
  expect((await runWavesmith(["update"])).code).not.toBe(0);
});

it("ends a command that hangs, with what it started", async () => {
  standIn(`sleep 60 & echo $! > "${folder}/child"; wait`);
  expect((await runWavesmith(["update"], 1500)).code).toBeNull();
  const child = Number(fs.readFileSync(path.join(folder, "child"), "utf8"));
  await vi.waitFor(() => expect(() => process.kill(child, 0)).toThrow());
});
