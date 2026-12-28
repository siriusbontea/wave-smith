/**
 * cli/real-io.ts — the machine behind `wavesmith`.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isatty } from "node:tty";
import { fileURLToPath } from "node:url";
import { readEnvFiles } from "./envfile.ts";
import { commandHasMarker, readProcessIdentity, SUPERVISOR_MARKER } from "./identity.ts";
import type { CliIo } from "./io.ts";
import { dropKeptBuild, hasKeptBuild, keepBuild, keptCommit, putBuildBack } from "./kept-build.ts";
import { hideAddress } from "./origin.ts";
import { lockDir, lockIsHeld, releaseLock, takeStartLock, updateLockDir } from "./lock.ts";
import { classifyDelete, commitDelete, deleteClassifyEnv } from "./uninstall-guard.ts";
import { readShortDisk } from "./memory-room.ts";
import { readHostedChoice } from "./music-engine.ts";
import { resolveConfiguredDir } from "./plans.ts";
import { addressesOnPort, parseLoopbackPids, parseLsof, parseProcNet } from "./ports.ts";
import { homeDir, repoRoot, stateDirectory } from "./paths.ts";
import { describeListener, isOpener, readRunningApp } from "./running-copy.ts";
import { supervise, waitFor } from "./supervise.ts";
import { cleanEnv } from "./update.ts";
import { WEIGHT_FILES } from "./weights.ts";

export function realIo(): CliIo {
  const root = repoRoot(import.meta.url, process.env);
  const home = homeDir();
  const stateDir = stateDirectory({ env: process.env, home, platform: process.platform });
  // Made when something is about to be written: looking at the state leaves nothing behind.
  const makeStateDir = () => fs.mkdirSync(stateDir, { recursive: true });
  const logPath = path.join(stateDir, "wavesmith.log");
  /** The step of an update that is at work: it goes on when the update itself is killed. */
  const stepPath = path.join(stateDir, "update-step.json");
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
  const takeLock = (dir: string) => {
    const self = readProcessIdentity(process.pid);
    if (!self?.startedAt) return false;
    makeStateDir();
    return takeStartLock({ dir, ownerPid: process.pid, ownerStartedAt: self.startedAt, identity: readProcessIdentity });
  };
  const appendLog = (text: string) => {
    try {
      makeStateDir();
      fs.appendFileSync(logPath, text);
    } catch {
      // A full disk. What was said is on the screen too.
    }
  };
  // For this process only. What it starts, such as the app, may start an update of its own later.
  const detached = process.env.WAVESMITH_UPDATE_DETACHED === "1";
  const cameFrom = (process.env.WAVESMITH_UPDATE_FROM ?? "").split(",").map(Number).filter((pid) => pid > 1);
  delete process.env.WAVESMITH_UPDATE_DETACHED;
  delete process.env.WAVESMITH_UPDATE_FROM;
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
    replaceText(file, data) {
      const next = `${file}.new`;
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(next, data);
        fs.renameSync(next, file);
        return true;
      } catch {
        fs.rmSync(next, { force: true });
        return false;
      }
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
      return takeLock(lockDir(stateDir));
    },
    releaseStartLock() {
      releaseLock(lockDir(stateDir));
    },
    startRunning() {
      return lockIsHeld(lockDir(stateDir), readProcessIdentity);
    },
    async waitUntilAnswering(port, budgetMs, pid) {
      const deadline = Date.now() + budgetMs;
      while (Date.now() < deadline) {
        try {
          process.kill(pid, 0);
        } catch {
          return false;
        }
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
      const place = realPath(root);
      return pids.map((pid) => {
        const see = (at: number) => {
          const identity = readProcessIdentity(at);
          return identity ? [{ pid: at, startedAt: identity.startedAt }] : [];
        };
        const opener = ancestorsOf(pid)
          .flatMap((parent) => {
            const identity = readProcessIdentity(parent.pid);
            return isOpener({ identity, folder: workingFolder(parent.pid), root: place, realPath }) ? see(parent.pid).filter(({ startedAt }) => startedAt === identity?.startedAt) : [];
          })
          .at(0);
        return describeListener({
          pid,
          identity: readProcessIdentity(pid),
          folder: workingFolder(pid),
          root: place,
          ...(opener ? { opener: { ...opener, children: childrenOf(opener.pid).flatMap(see) } } : {}),
        });
      });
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
    async songInProgress(port) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/jobs`, { signal: AbortSignal.timeout(ASK_LIMIT_MS) });
        const { jobs } = (await response.json()) as { jobs?: unknown };
        if (!response.ok || !Array.isArray(jobs)) return null;
        return jobs.some((job: { status?: unknown } | null) => job?.status === "running" || job?.status === "queued");
      } catch {
        return null;
      }
    },
    async downloadInProgress(port) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/update`, { signal: AbortSignal.timeout(ASK_LIMIT_MS) });
        const { downloading } = (await response.json()) as { downloading?: unknown };
        return response.ok && typeof downloading === "boolean" ? downloading : null;
      } catch {
        return null;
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
    packagesPresent() {
      return ["zod", "better-sqlite3"].every((name) => fs.existsSync(path.join(root, "node_modules", name, "package.json")));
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
    signalOnly(pid, signal) {
      try {
        process.kill(pid, signal);
      } catch {
        // Already gone.
      }
    },
    git(args, env, limitMs) {
      const result = spawnSync("git", args, {
        cwd: root,
        encoding: "utf8",
        // A connection through ssh has no limit of its own, and can wait for ever.
        ...(limitMs ? { timeout: limitMs } : {}),
        maxBuffer: 64 * 1024 * 1024,
        env: cleanEnv(process.env, {
          // Its words are read here. And a look must not write to the copy.
          LC_ALL: "C",
          GIT_OPTIONAL_LOCKS: "0",
          // Gives up on a connection that brings nothing any more.
          GIT_HTTP_LOW_SPEED_LIMIT: "1",
          GIT_HTTP_LOW_SPEED_TIME: "30",
          // Nobody is there to answer a question about a password.
          ...(isatty(0) ? {} : { GIT_TERMINAL_PROMPT: "0" }),
          ...env,
        }),
      });
      const late = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
      return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr || result.error?.message || "", ...(late ? { late } : {}) };
    },
    step(command, args, { shielded = false } = {}) {
      // The program that prepares the library makes no folder, and fails when there is none yet.
      const library: Record<string, string> = args.includes("db:migrate")
        ? { DATA_DIR: resolveConfiguredDir(root, readEnvFiles(root, readText), "DATA_DIR", "data", process.env) }
        : {};
      if (library.DATA_DIR) fs.mkdirSync(library.DATA_DIR, { recursive: true });
      return new Promise((resolve) => {
        const child = spawn(command, args, {
          cwd: root,
          env: cleanEnv(process.env, library),
          // Control-C goes to every process of the Terminal window, but not to one in a group of its own.
          detached: shielded,
          // Through this process, so that a step does not fail when the window it was typed in is closed.
          stdio: [command === "git" ? "inherit" : "ignore", "pipe", "pipe"],
        });
        const startedAt = child.pid ? readProcessIdentity(child.pid)?.startedAt : undefined;
        if (startedAt) this.replaceText(stepPath, JSON.stringify({ pid: child.pid, startedAt }));
        const hide = command === "git" ? hideAddress(this.git) : (text: string) => text;
        const tell = (text: string) => {
          process.stderr.write(text);
          appendLog(text);
        };
        let ended = false;
        const end = (code: number) => {
          if (ended) return;
          ended = true;
          clearTimeout(limit);
          fs.rmSync(stepPath, { force: true });
          if (!hide && code !== 0) tell("git could not do this step. Its own words are left out here, because the address of this copy is not written in a usual way.\n");
          resolve({ code });
        };
        // The programs for the packages give up on a connection by themselves. One of git through ssh may not.
        const limit = setTimeout(() => {
          if (command !== "git") return;
          tell(`This step took longer than ${GIT_STEP_LIMIT_MS / 60_000} minutes, so it was ended.\n`);
          child.kill("SIGTERM");
          // What git had started can still hold its output open.
          for (const out of [child.stdout, child.stderr]) out?.destroy();
          end(1);
        }, GIT_STEP_LIMIT_MS);
        limit.unref();
        for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
          const say = (text: string) => {
            to.write(text);
            appendLog(text);
          };
          // git prints the address it asks. A line at a time, so that none is cut in two.
          let rest = "";
          from?.setEncoding("utf8").on("data", (text: string) => {
            if (!hide) return;
            if (command !== "git") return say(text);
            const lines = (rest + text).split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) say(hide(`${line}\n`));
          });
          from?.on("end", () => rest && hide && say(hide(rest)));
        }
        child.on("error", (error) => {
          tell(`${error.message}\n`);
          end(1);
        });
        child.on("close", (code) => end(code ?? 1));
      });
    },
    stepLeft() {
      try {
        const { pid, startedAt } = JSON.parse(readText(stepPath) ?? "null") as { pid: number; startedAt: string };
        return readProcessIdentity(pid)?.startedAt === startedAt;
      } catch {
        return false;
      }
    },
    appendLog,
    beginUpdate() {
      return takeLock(updateLockDir(stateDir));
    },
    holdSignals() {
      for (const signal of ["SIGINT", "SIGHUP"] as const) process.on(signal, ignoreSignal);
    },
    endUpdate() {
      for (const signal of ["SIGINT", "SIGHUP"] as const) process.off(signal, ignoreSignal);
      releaseLock(updateLockDir(stateDir));
    },
    updateRunning() {
      return lockIsHeld(updateLockDir(stateDir), readProcessIdentity);
    },
    startedByApp() {
      return !detached && ancestorsOf(process.pid).some(({ command }) => /^\S*node\S*\s/.test(command) && commandHasMarker(command, SUPERVISOR_MARKER));
    },
    spawnUpdate(args) {
      const child = spawn(process.execPath, ["--experimental-strip-types", mainPath, "update", ...args], {
        cwd: root,
        detached: true,
        stdio: "ignore",
        env: cleanEnv(process.env, {
          WAVESMITH_UPDATE_DETACHED: "1",
          WAVESMITH_UPDATE_FROM: ancestorsOf(process.pid).map(({ pid }) => pid).join(","),
        }),
      });
      child.on("error", () => {
        // Then it has no number either, which is what the caller looks at.
      });
      child.unref();
      return child.pid ?? null;
    },
    hasKeptBuild: () => hasKeptBuild(root),
    keptCommit: () => keptCommit(root),
    keepBuild: (commit) => keepBuild(root, commit),
    putBuildBack: () => putBuildBack(root),
    dropKeptBuild: () => dropKeptBuild(root),
    ancestors() {
      return [...cameFrom, ...ancestorsOf(process.pid).map(({ pid }) => pid)];
    },
    programsAt(program) {
      const place = realPath(program);
      const listed = spawnSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).stdout || "";
      const found: { pid: number; startedAt: string }[] = [];
      for (const line of listed.split("\n")) {
        const [, pid, name] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
        if (!pid || !name || path.basename(name) !== path.basename(program)) continue;
        const identity = readProcessIdentity(Number(pid));
        // The name is only where to look. The file it runs from is the proof.
        if (identity?.executable && realPath(identity.executable) === place) found.push({ pid: Number(pid), startedAt: identity.startedAt });
      }
      return found;
    },
    otherMenuBarApps(app) {
      const listed = spawnSync("ps", ["-axo", "comm="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).stdout || "";
      const running = listed.split("\n").flatMap((name) => /^(\/.*\.app)\/Contents\/MacOS\/Wavesmith$/.exec(name.trim())?.[1] ?? []);
      return [...new Set(["/Applications/Wavesmith.app", ...running])].filter(
        (place) => realPath(place) !== realPath(app) && (readText(path.join(place, "Contents/Info.plist")) ?? "").includes("<string>com.wavesmith.menubar</string>"),
      );
    },
    openApp(app) {
      spawnSync("open", ["-g", app], { stdio: "ignore" });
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

/** Longer than any download of a new version should take. Until it ends, nothing else can be started. */
const GIT_STEP_LIMIT_MS = 30 * 60_000;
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

/** The processes above one: pnpm, and above that what started pnpm. */
function ancestorsOf(pid: number): { pid: number; command: string }[] {
  const ask = (field: string, of: number) =>
    (spawnSync("ps", ["-o", `${field}=`, "-p", String(of)], { encoding: "utf8" }).stdout || "").trim();
  const found: { pid: number; command: string }[] = [];
  for (let at = Number(ask("ppid", pid)); at > 1 && found.length < 8; at = Number(ask("ppid", at))) {
    found.push({ pid: at, command: ask("args", at) });
  }
  return found;
}

function childrenOf(pid: number): number[] {
  const listed = spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).stdout || "";
  return listed
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .flatMap(([child, parent]) => (child && parent === pid ? [child] : []));
}

const ignoreSignal = () => {};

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
