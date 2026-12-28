/**
 * cli/identity.ts — a pid is Wavesmith only when the command, the executable, and the start time match.
 * A reused pid after reboot or exit has a different start time. That is stale.
 * Callers must not signal a stale pid.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";

export const SUPERVISOR_MARKER = "cli/main.ts";
export const ENGINE_MARKER = "acestep-api";
export const APP_MARKER = "next";

export interface ProcessIdentity {
  /** NUL-separated argv when it comes from the OS. A space-joined string is split on spaces. */
  command: string;
  startedAt: string;
  /** The start time as older copies recorded it. macOS: local time, with no zone. Linux: by the clock. */
  localStartedAt?: string;
  /** Real executable path. A renamed argv still has to be this binary. */
  executable?: string;
}

function splitArgv(command: string): string[] {
  const parts = command.includes("\0") ? command.split("\0") : command.split(/\s+/);
  return parts.filter((part) => part.length > 0);
}

/** An argv element is the marker itself or a path that ends at the marker. A longer string that merely contains it is not. */
export function argvHasExactPath(argv: readonly string[], marker: string): boolean {
  const suffix = `/${marker}`;
  const windows = `\\${marker}`;
  return argv.some((arg) => arg === marker || arg.endsWith(suffix) || arg.endsWith(windows));
}

export function commandHasMarker(command: string, marker: string): boolean {
  const argv = splitArgv(command);
  if (marker === APP_MARKER) {
    const hasNext = argvHasExactPath(argv, "next");
    return hasNext && (argv.includes("--hostname") || argv.includes("start"));
  }
  return argvHasExactPath(argv, marker);
}

/** Next renames the process that serves the pages to "next-server (v16…)". Before that it is `next start` or `next dev`. */
export function isAppServer({ command, executable = "" }: Pick<ProcessIdentity, "command" | "executable">): boolean {
  return (/^next-server \(/.test(command) || commandHasMarker(command, APP_MARKER)) && executableMatches(executable, APP_MARKER);
}

function executableBasename(executable: string): string {
  const parts = executable.split(/[/\\]/);
  const base = parts[parts.length - 1] ?? executable;
  // Some Linux systems name the program nodejs or node-22, and node is only a link to it.
  return /^node(js|-\d+)$/.test(base) ? "node" : base;
}

const EXECUTABLES: Record<string, readonly string[]> = {
  [SUPERVISOR_MARKER]: ["node"],
  [ENGINE_MARKER]: ["uv", "python", "python3", "python3.12", "acestep-api"],
  [APP_MARKER]: ["node", "pnpm"],
};

export function executableMatches(executable: string, marker: string): boolean {
  const base = executableBasename(executable);
  return (EXECUTABLES[marker] ?? []).includes(base);
}

function isOurProgram(actual: ProcessIdentity, marker: string): boolean {
  if (!commandHasMarker(actual.command, marker)) return false;
  const executable = actual.executable?.trim() ?? "";
  return executable.length > 0 && executableMatches(executable, marker);
}

/** Start time, an exact argv path, and a real executable must all match. An empty executable fails closed. */
export function isOurProcess(input: {
  expectedStartedAt: string;
  marker: string;
  actual: ProcessIdentity | null;
}): boolean {
  if (!input.actual) return false;
  if (!input.expectedStartedAt) return false;
  const { startedAt, localStartedAt } = input.actual;
  if (startedAt !== input.expectedStartedAt && localStartedAt !== input.expectedStartedAt) return false;
  return isOurProgram(input.actual, input.marker);
}

/** `Wed Dec 23 22:36:13 2026`, with no zone after it. */
const ZONELESS_START = /^[A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/;

const QUARTER_HOUR = 15 * 60_000;

/**
 * Read as if it were UTC, zoneless text is off by its zone: a quarter-hour step
 * from -12 to +14 hours. Any other gap means a different process. This only
 * rules a process out. A possible gap is not proof, and never allows a signal.
 */
function couldBeZoneOffset(zoneless: string, startedAt: string): boolean {
  const real = /^\d+\.\d+$/.test(startedAt) ? Math.floor(Number(startedAt)) * 1000 : Date.parse(startedAt);
  const gap = Date.parse(`${zoneless} UTC`) - real;
  if (!Number.isFinite(gap)) return true;
  return gap % QUARTER_HOUR === 0 && gap >= -12 * 3_600_000 && gap <= 14 * 3_600_000;
}

/**
 * An older copy recorded its start in local time without naming the zone. After
 * the zone changes, that text cannot prove that this is the same process. Unless
 * the times rule it out, it must not be signalled and its pid file must be kept.
 */
export function isUnprovenLocalStart(input: {
  expectedStartedAt: string;
  marker: string;
  actual: ProcessIdentity | null;
}): boolean {
  if (!input.actual || !ZONELESS_START.test(input.expectedStartedAt)) return false;
  if (!couldBeZoneOffset(input.expectedStartedAt, input.actual.startedAt)) return false;
  return isOurProgram(input.actual, input.marker) && !isOurProcess(input);
}

/** Older Linux records: the start of this boot by the clock, and the ticks since then. */
const CLOCK_START = /^\d+:(\d+)$/;

/**
 * Linux. The process says what Wavesmith's says, but the record cannot prove it. Either the clock was
 * corrected since an older record was written, or the program behind it is not one we know, as under
 * an emulator. It must not be signalled, and its pid file must be kept.
 */
export function isUnprovenLinuxStart(input: {
  expectedStartedAt: string;
  marker: string;
  actual: ProcessIdentity | null;
}): boolean {
  const ticks = /^[0-9a-f-]+:(\d+)$/.exec(input.actual?.startedAt ?? "")?.[1];
  if (!input.actual || !ticks || isOurProcess(input)) return false;
  if (!commandHasMarker(input.actual.command, input.marker)) return false;
  return input.expectedStartedAt === input.actual.startedAt || CLOCK_START.exec(input.expectedStartedAt)?.[1] === ticks;
}

/** Field 22 of /proc/pid/stat, after the comm field which may contain spaces and parentheses. */
export function parseProcStatStart(stat: string): string | null {
  const end = stat.lastIndexOf(")");
  if (end < 0) return null;
  const fields = stat.slice(end + 2).trim().split(/\s+/);
  const ticks = fields[19];
  if (!ticks || !/^\d+$/.test(ticks)) return null;
  return ticks;
}

export function parseBtime(stat: string): string | null {
  const line = stat.split("\n").find((row) => row.startsWith("btime "));
  const value = line?.split(/\s+/)[1];
  if (!value || !/^\d+$/.test(value)) return null;
  return value;
}

/** macOS `sysctl kern.proc.pid` start time, as seconds.microseconds. Locale does not matter. */
export function parseKernProcStart(text: string): string | null {
  const at = text.indexOf("p_starttime");
  const source = at >= 0 ? text.slice(at) : text;
  const sec = source.match(/(?:tv_)?sec\s*=\s*(\d+)/)?.[1];
  if (!sec) return null;
  const usec = source.match(/(?:tv_)?usec\s*=\s*(\d+)/)?.[1] ?? "0";
  return `${sec}.${usec.padStart(6, "0").slice(0, 6)}`;
}

/**
 * The same reader records the pid file and checks it later.
 * Linux uses the id of this boot plus the ticks since it. The boot time in /proc/stat is worked out from
 * the clock, so it moves when the clock is corrected. macOS uses `ps` lstart in UTC, so a
 * laptop that changes time zone still reads the same text.
 * Mixing the two formats would look like a mismatch, so a box with /proc never falls through to ps.
 */
export function readProcessIdentity(pid: number): ProcessIdentity | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (fs.existsSync("/proc/self/stat")) return readProcIdentity(pid);
  return readPsIdentity(pid);
}

function readProcIdentity(pid: number): ProcessIdentity | null {
  try {
    const argv = fs.readFileSync(`/proc/${pid}/cmdline`).toString("utf8").split("\0").filter((part) => part.length > 0);
    if (argv.length === 0) return null;
    const ticks = parseProcStatStart(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
    const btime = parseBtime(fs.readFileSync("/proc/stat", "utf8"));
    const boot = bootId() ?? btime;
    if (!ticks || !btime || !boot) return null;
    let executable = "";
    try {
      executable = fs.realpathSync(`/proc/${pid}/exe`);
    } catch {
      executable = replacedExecutable(pid);
    }
    return { command: argv.join("\0"), startedAt: `${boot}:${ticks}`, localStartedAt: `${btime}:${ticks}`, executable };
  } catch {
    return null;
  }
}

function bootId(): string | null {
  try {
    const id = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    return /^[0-9a-f-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * An update of Node replaces the program while it runs. The kernel then names it
 * "/usr/bin/node (deleted)", which is no file any more, but still what is running.
 */
function replacedExecutable(pid: number): string {
  try {
    return parseDeletedExecutable(fs.readlinkSync(`/proc/${pid}/exe`));
  } catch {
    return "";
  }
}

export function parseDeletedExecutable(link: string): string {
  return link.endsWith(" (deleted)") ? link.slice(0, -" (deleted)".length) : "";
}

function readPsIdentity(pid: number): ProcessIdentity | null {
  const env = { ...process.env, LC_ALL: "C", LANG: "C" };
  const sysctl = spawnSync("sysctl", ["-n", `kern.proc.pid.${pid}`], { encoding: "utf8", env });
  const lstart = (zone: Record<string, string>) => {
    const started = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...env, ...zone } });
    return started.status === 0 ? started.stdout.trim() : "";
  };
  const localStartedAt = lstart({});
  let startedAt = sysctl.status === 0 ? parseKernProcStart(sysctl.stdout || "") : null;
  if (!startedAt) {
    const utc = lstart({ TZ: "UTC" });
    if (!utc) return null;
    startedAt = `${utc} UTC`;
  }
  const command = spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8", env });
  const comm = spawnSync("ps", ["-o", "stat=,comm=", "-p", String(pid)], { encoding: "utf8", env });
  if (command.status !== 0) return null;
  const cmd = command.stdout.trim();
  if (!cmd) return null;
  const [, state = "", listed = ""] = /^\s*(\S+)\s+(.*)$/m.exec(comm.stdout || "") ?? [];
  // It has ended, and only waits until its parent takes note. Linux has no command line for it either.
  if (state.startsWith("Z")) return null;
  const executable = realExecutable(pid, env) || listed.trim();
  return { command: cmd, startedAt, localStartedAt, executable };
}

/**
 * `lsof -d txt -Fn` lists the program first, then every library it loaded.
 * A library name never matches a Wavesmith executable, so reading any other
 * row makes stop and status miss a running copy.
 */
export function parseLsofExecutable(output: string): string {
  const first = output.split("\n").find((line) => line.startsWith("n") && line.length > 1);
  return first?.slice(1) ?? "";
}

/** macOS has no /proc/pid/exe. lsof's first txt entry is the binary, not the name set with exec -a. */
function realExecutable(pid: number, env: NodeJS.ProcessEnv): string {
  const lsof = spawnSync("lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn"], { encoding: "utf8", env });
  if (lsof.status !== 0 || !lsof.stdout) return "";
  return parseLsofExecutable(lsof.stdout);
}
