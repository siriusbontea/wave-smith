/**
 * The machine behind the wavesmith command, as a fake: files are kept in memory, and what
 * the command would run or end is only written down.
 */
import fs from "node:fs";
import type { CliIo } from "../cli/io.ts";

/** The answers of git in a copy at commit aaaa, when its origin has this one. */
export function originWith(latest: string): CliIo["git"] {
  const commit = "a".repeat(40);
  return (args) => {
    if (args[0] === "ls-remote") return { code: 0, stdout: `${latest}\trefs/heads/main\n`, stderr: "" };
    if (args[0] === "rev-parse") return { code: 0, stdout: `${commit}\n`, stderr: "" };
    // The newest version is not older than this one.
    if (args[0] === "merge-base") return { code: args[2] === latest && latest !== commit ? 1 : 0, stdout: "", stderr: "" };
    if (args[0] === "diff" || args[0] === "ls-files") return { code: 0, stdout: "", stderr: "" };
    return { code: 0, stdout: "main\n", stderr: "" };
  };
}
export const nothingNewer = originWith("a".repeat(40));

export function fakeIo(overrides: Partial<CliIo> = {}): CliIo & {
  out: string;
  err: string;
  removed: string[];
  written: Record<string, string>;
  spawned: number;
  supervised: number;
  execs: string[][];
  log: string;
} {
  const files: Record<string, string> = {};
  const alive = new Set<number>();
  const io = {
    out: "",
    err: "",
    removed: [] as string[],
    written: files,
    spawned: 0,
    supervised: 0,
    execs: [] as string[][],
    log: "",
    stdout(text: string) {
      io.out += text;
    },
    stderr(text: string) {
      io.err += text;
    },
    env: { PORT: "3000" } as Record<string, string | undefined>,
    platform: "darwin",
    home: "/Users/ada",
    root: "/Users/ada/Wavesmith",
    stateDir: "/Users/ada/Library/Application Support/Wavesmith",
    uid: 501,
    readText(file: string) {
      // The build was made from the files that are there.
      return files[file] ?? (file.endsWith("/.next/WAVESMITH_BUILT_FROM") ? `${"a".repeat(40)}\nbuild-1\n` : null);
    },
    modifiedAt(file: string) {
      return file in files ? Date.now() : null;
    },
    writeText(file: string, data: string) {
      files[file] = data;
    },
    replaceText(file: string, data: string) {
      files[file] = data;
      return true;
    },
    remove(file: string) {
      io.removed.push(file);
      delete files[file];
    },
    removeIfEmpty(folder: string) {
      if (fs.existsSync(folder)) {
        try {
          fs.rmdirSync(folder);
        } catch {
          return false;
        }
      }
      io.removed.push(folder);
      return true;
    },
    libraryLoads() {
      return true;
    },
    exists(file: string) {
      return file in files || file.endsWith("/.git") || file.endsWith("/.venv/bin/acestep-api") || file.endsWith("BUILD_ID");
    },
    folderBytes() {
      return null as number | null;
    },
    pidAlive(pid: number) {
      return alive.has(pid);
    },
    processIdentity() {
      return null;
    },
    acquireStartLock() {
      return true;
    },
    releaseStartLock() {},
    startRunning() {
      return false;
    },
    async waitUntilAnswering() {
      return true;
    },
    listenAddresses() {
      return [] as string[];
    },
    loopbackListeners() {
      return null;
    },
    realPath(file: string) {
      return file;
    },
    async runningApp() {
      return null;
    },
    async songInProgress() {
      return null as boolean | null;
    },
    async downloadInProgress() {
      return null as boolean | null;
    },
    signalOnly(pid: number) {
      alive.delete(pid);
    },
    /** A copy with a newer version at its origin. */
    git: originWith("b".repeat(40)),
    async step(command: string, args: string[]): Promise<{ code: number }> {
      return io.exec(command, args);
    },
    stepLeft() {
      return false;
    },
    appendLog(text: string) {
      io.log += text;
    },
    beginUpdate() {
      return true;
    },
    holdSignals() {},
    endUpdate() {},
    updateRunning() {
      return false;
    },
    startedByApp() {
      return false;
    },
    spawnUpdate() {
      return 4343 as number | null;
    },
    hasKeptBuild() {
      return false;
    },
    keptCommit() {
      return null as string | null;
    },
    keepBuild() {
      return true;
    },
    putBuildBack() {},
    dropKeptBuild() {},
    ancestors() {
      return [] as number[];
    },
    programsAt() {
      return [] as { pid: number; startedAt: string }[];
    },
    otherMenuBarApps() {
      return [] as string[];
    },
    openApp() {},
    buildId() {
      return "build-1";
    },
    shortDisk() {
      return null;
    },
    setupPage() {
      return "none" as const;
    },
    closeSetupPage() {},
    diskFreeBytes() {
      return 40 * 1024 * 1024 * 1024;
    },
    command(name: string) {
      if (name === "node") return { ok: true, version: "v22.14.0" };
      return { ok: true, version: `${name} 1` };
    },
    async engineHealthy() {
      return true;
    },
    weightsPresent() {
      return true;
    },
    hostedEngine() {
      return null;
    },
    packagesPresent() {
      return true;
    },
    buildPresent() {
      return true;
    },
    exec(command: string, args: string[]) {
      io.execs.push([command, ...args]);
      return { code: 0 };
    },
    spawnSupervisor() {
      io.spawned += 1;
      alive.add(4242);
      return 4242;
    },
    async supervise() {
      io.supervised += 1;
      return 0;
    },
    signal(pid: number) {
      alive.delete(pid);
    },
    openUrl() {},
    isTty() {
      return false;
    },
    prompt() {
      return "n";
    },
    sleep() {},
    logText() {
      return "engine ready\napp ready\n";
    },
    followLogs() {},
    ...overrides,
  };
  return io;
}
