/**
 * cli/real-io.ts — the machine behind `wavesmith`.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isatty } from "node:tty";
import { fileURLToPath } from "node:url";
import { readEnvFiles } from "./envfile.ts";
import { readProcessIdentity } from "./identity.ts";
import type { CliIo } from "./io.ts";
import { lockDir, releaseLock, takeStartLock } from "./lock.ts";
import { classifyDelete, commitDelete, deleteClassifyEnv } from "./uninstall-guard.ts";
import { readShortDisk } from "./memory-room.ts";
import { readHostedChoice } from "./music-engine.ts";
import { resolveConfiguredDir } from "./plans.ts";
import { addressesOnPort, parseLoopbackPids, parseLsof, parseProcNet } from "./ports.ts";
import { homeDir, repoRoot, stateDirectory } from "./paths.ts";
import { describeListener, readRunningApp } from "./running-copy.ts";
import { supervise, waitFor } from "./supervise.ts";
import { WEIGHT_FILES } from "./weights.ts";

export function realIo(): CliIo {
  const root = repoRoot(import.meta.url, process.env);
  const home = homeDir();
  const stateDir = stateDirectory({ env: process.env, home, platform: process.platform });
  // Made when something is about to be written: looking at the state leaves nothing behind.
  const makeStateDir = () => fs.mkdirSync(stateDir, { recursive: true });
  const logPath = path.join(stateDir, "wavesmith.log");
  const setupUi = (action: "status" | "stop") =>
    spawnSync("bash", [path.join(root, "scripts", "setup-ui.sh"), action], {
      stdio: ["ignore", "ignore", action === "status" ? "inherit" : "ignore"],
      env: { ...process.env, WAVESMITH_STATE_DIR: stateDir },
    }).status;
  const readText = (file: string) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
  };
  const mainPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "main.ts");

  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    platform: process.platform,
    home,
    root,
    stateDir,
    uid: typeof process.getuid === "function" ? process.getuid() : 0,
    readText,
    modifiedAt(file) {
      return fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;
    },
    writeText(file, data) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
    },
    remove(file) {
      const verdict = classifyDelete(file, {
        home,
        root,
        env: deleteClassifyEnv({ root, stateDir, env: process.env, envText: readEnvFiles(root, readText) }),
      });
      if (!verdict.ok && !verdict.unlinkOnly) {
        process.stderr.write(`${verdict.message}\n`);
        return;
      }
      commitDelete(file, verdict);
    },
    removeIfEmpty(folder) {
      try {
        fs.rmdirSync(folder);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === "ENOENT";
      }
    },
    exists(file) {
      return fs.existsSync(file);
    },
    folderBytes(folder) {
      if (!fs.existsSync(folder)) return null;
      // A trailing slash, because the folder can be a link to another disk. Ends with 1 when a part can't be read.
      const measured = spawnSync("du", ["-sk", `${folder}/`], { encoding: "utf8", timeout: MEASURE_LIMIT_MS, stdio: ["ignore", "pipe", "ignore"] });
      const kb = measured.status === 0 ? Number.parseInt(measured.stdout, 10) : Number.NaN;
      return Number.isFinite(kb) ? kb * 1024 : null;
    },
    pidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    processIdentity(pid) {
      return readProcessIdentity(pid);
    },
    acquireStartLock() {
      const self = readProcessIdentity(process.pid);
      if (!self?.startedAt) return false;
      makeStateDir();
      return takeStartLock({
        dir: lockDir(stateDir),
        ownerPid: process.pid,
        ownerStartedAt: self.startedAt,
        identity: readProcessIdentity,
      });
    },
    releaseStartLock() {
      releaseLock(lockDir(stateDir));
    },
    async waitUntilAnswering(port, budgetMs) {
      const deadline = Date.now() + budgetMs;
      while (Date.now() < deadline) {
        const addresses = listenAddresses(port);
        if (addresses.includes("127.0.0.1") || addresses.includes("::1")) {
          return waitFor(`http://127.0.0.1:${port}/api/health`, deadline - Date.now());
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      return false;
    },
    listenAddresses(port) {
      return listenAddresses(port);
    },
    loopbackListeners(port) {
      // Without lsof, as on some Linux computers, and for another account's program there is no answer.
      const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"], { encoding: "utf8" });
      const pids = parseLoopbackPids(result.stdout || "", port);
      if (pids.length === 0) return null;
      return pids.map((pid) =>
        describeListener({ pid, identity: readProcessIdentity(pid), folder: workingFolder(pid), root: realPath(root), parents: parentCommands(pid) }),
      );
    },
    realPath(file) {
      return realPath(file);
    },
    async runningApp(port) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(ASK_LIMIT_MS) });
        return readRunningApp(await response.json());
      } catch (error) {
        return (error as Error).name === "TimeoutError" ? "silent" : null;
      }
    },
    setupPage() {
      if (!fs.existsSync(path.join(stateDir, "setup-ui.pid"))) return "none";
      const status = setupUi("status");
      return status === 0 ? "open" : status === 2 ? "unproven" : "none";
    },
    closeSetupPage() {
      setupUi("stop");
    },
    diskFreeBytes() {
      try {
        const stats = fs.statfsSync(root);
        return Number(stats.bavail) * Number(stats.bsize);
      } catch {
        return 0;
      }
    },
    command(name) {
      // ffmpeg takes one dash. With two it ends with an error, although it is installed.
      const result = spawnSync(name, [name === "ffmpeg" ? "-version" : "--version"], { encoding: "utf8" });
      if (result.error || result.status !== 0) return { ok: false, version: "" };
      const version = `${result.stdout || result.stderr || ""}`.trim().split("\n")[0] ?? "";
      return { ok: true, version };
    },
    async engineHealthy() {
      try {
        const response = await fetch("http://127.0.0.1:8001/health", { signal: AbortSignal.timeout(2000) });
        return response.ok;
      } catch {
        return false;
      }
    },
    weightsPresent() {
      const engineDir = resolveConfiguredDir(root, readEnvFiles(root, readText), "ENGINE_DIR", "engine/ACE-Step-1.5", process.env);
      return WEIGHT_FILES.every((file) => fs.existsSync(path.join(engineDir, "checkpoints", file)));
    },
    hostedEngine() {
      return readHostedChoice(root, process.env, readEnvFiles(root, readText));
    },
    libraryLoads() {
      // In a process of its own: this one may have the older file open after a rebuild.
      const script = 'new (require("better-sqlite3"))(":memory:")';
      return spawnSync(process.execPath, ["-e", script], { cwd: root, stdio: "ignore" }).status === 0;
    },
    buildPresent() {
      return fs.existsSync(path.join(root, ".next", "BUILD_ID"));
    },
    buildId() {
      return readText(path.join(root, ".next", "BUILD_ID"))?.trim() || null;
    },
    shortDisk() {
      // Whether the models are loaded is not known here. Without them a song needs more room.
      return readShortDisk(false);
    },
    exec(command, args) {
      // Without a login item, which is usual, launchctl answers "Boot-out failed … try as root". Nobody should do that.
      const quiet = command === "launchctl" && (args[0] === "bootout" || args[0] === "print");
      const result = spawnSync(command, args, { cwd: root, stdio: quiet ? "ignore" : "inherit", env: process.env });
      return { code: result.status ?? 1 };
    },
    spawnSupervisor(extra) {
      makeStateDir();
      const logFd = fs.openSync(logPath, "a");
      const child = spawn(process.execPath, ["--experimental-strip-types", mainPath, "__supervise"], {
        cwd: root,
        detached: true,
        stdio: ["ignore", logFd, logFd],
        env: { ...process.env, ...extra, WAVESMITH_DAEMON: "1" },
      });
      child.unref();
      fs.closeSync(logFd);
      return child.pid ?? null;
    },
    supervise(flags) {
      return supervise(flags);
    },
    signal(pid, signal) {
      try {
        process.kill(-pid, signal);
      } catch {
        // Not a process group.
      }
      try {
        process.kill(pid, signal);
      } catch {
        // Already gone.
      }
    },
    openUrl(url) {
      const command = process.platform === "darwin" ? "open" : "xdg-open";
      const child = spawn(command, [url], { detached: true, stdio: "ignore" });
      child.on("error", () => {
        // No desktop, as on a Linux server. The address is already on stdout.
      });
      child.unref();
    },
    isTty() {
      // Not process.stdin.isTTY: only touching process.stdin makes the terminal answer
      // "nothing there yet" instead of waiting, and prompt() would read no answer.
      return isatty(0);
    },
    prompt(question) {
      process.stdout.write(question);
      const buffer = Buffer.alloc(512);
      let line = "";
      for (;;) {
        try {
          const count = fs.readSync(0, buffer, 0, buffer.length, null);
          if (count === 0) return null;
          line += buffer.toString("utf8", 0, count);
          if (line.includes("\n")) return line;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "EAGAIN" && code !== "EINTR") {
            process.stderr.write(`\nCould not read your answer (${code ?? "unknown error"}).\n`);
            return null;
          }
          // Another program left this terminal in the mode that does not wait.
          pause(100);
        }
      }
    },
    sleep(ms) {
      pause(ms);
    },
    logText() {
      try {
        return fs.readFileSync(logPath, "utf8");
      } catch {
        return null;
      }
    },
    followLogs() {
      if (!fs.existsSync(logPath)) {
        process.stdout.write("No log yet. Start Wavesmith, then run: wavesmith logs -f\n");
        return;
      }
      spawnSync("tail", ["-n", "200", "-f", logPath], { stdio: "inherit" });
    },
  };
}

/** Many small files on a slow disk take long to add up. The size is a help, not a condition. */
const MEASURE_LIMIT_MS = 30_000;
/**
 * Before the app answers, it waits up to 3 s for a busy engine (lib/engine/acestep.ts) and
 * 2 s for Ollama (lib/lyrics/ollama.ts). So a healthy app needs 5 s at most, and nobody waits longer than 6.
 */
const ASK_LIMIT_MS = 6000;

function realPath(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

/** Where a process runs, with links resolved. */
function workingFolder(pid: number): string | null {
  const result = spawnSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { encoding: "utf8" });
  const folder = (result.stdout || "").split("\n").find((line) => line.startsWith("n/"));
  return folder ? realPath(folder.slice(1)) : null;
}

/** The commands above a process: pnpm, and above that what started pnpm. */
function parentCommands(pid: number): string[] {
  const ask = (field: string, of: number) =>
    (spawnSync("ps", ["-o", `${field}=`, "-p", String(of)], { encoding: "utf8" }).stdout || "").trim();
  const commands: string[] = [];
  for (let at = Number(ask("ppid", pid)); at > 1 && commands.length < 6; at = Number(ask("ppid", at))) {
    commands.push(ask("args", at));
  }
  return commands;
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function listenAddresses(port: number): string[] {
  if (fs.existsSync("/proc/net/tcp")) {
    const v4 = parseProcNet(fs.readFileSync("/proc/net/tcp", "utf8"), "v4");
    const v6 = fs.existsSync("/proc/net/tcp6") ? parseProcNet(fs.readFileSync("/proc/net/tcp6", "utf8"), "v6") : [];
    return [...new Set(addressesOnPort([...v4, ...v6], port))];
  }
  const result = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  return [...new Set(addressesOnPort(parseLsof(result.stdout || ""), port))];
}
