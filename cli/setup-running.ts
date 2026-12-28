/**
 * cli/setup-running.ts — the one rule for "is setup running?", for the app and
 * for the wavesmith command. It is here because the command cannot load files
 * from lib/ (see cli/setup-command.ts).
 *
 * An installer that is killed, or loses power, never writes "stopped". So it notes its process
 * (cli/process-note.ts), and a setup whose process is gone is not under way. A note without a process
 * is from an installer from before that. It can't be judged, only ruled out: when it was
 * written before this computer started, or more than STALE_AFTER_MS ago.
 */
import os from "node:os";
import { readProcessIdentity } from "./identity.ts";

/**
 * Long on purpose. The model download writes every two seconds, but fetching
 * the engine's packages (about 1.4 GB on disk) writes nothing until it is done.
 * Calling a live installer dead could lose a paid song; the reverse only costs a wait.
 */
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

function isStale(writtenAt: number): boolean {
  const now = Date.now();
  // Also far in the future: the clock was changed, so the time proves nothing.
  if (Math.abs(now - writtenAt) > STALE_AFTER_MS) return true;
  // A minute of slack, because the start time is rounded.
  return writtenAt < now - os.uptime() * 1000 - 60_000;
}

/** When the process with this number started. Null when there is none. */
export type StartOf = (pid: number) => string | null;
const startOf: StartOf = (pid) => readProcessIdentity(pid)?.startedAt ?? null;

/** "unsure": its note says so, and nothing shows whether the installer is still there. */
export type SetupState = "running" | "unsure" | "no";

/** `raw`: the text of setup-progress.json. `writtenAt`: when the file was last written, in ms. Null when there is none. */
export function setupState(raw: string | null, writtenAt: number | null, started: StartOf = startOf): SetupState {
  if (raw === null || writtenAt === null) return "no";
  try {
    const value = JSON.parse(raw) as { running?: unknown; process?: { pid?: unknown; startedAt?: unknown } | null } | null;
    if (value?.running !== true) return "no";
    const { pid, startedAt } = value.process ?? {};
    // Another program can have got its number since. That one has another start.
    if (typeof pid === "number" && typeof startedAt === "string") return started(pid) === startedAt ? "running" : "no";
    return isStale(writtenAt) ? "no" : "unsure";
  } catch {
    return "no";
  }
}

/** For what must not begin beside a setup, such as a paid song: one that can't be judged counts too. */
export function setupIsRunning(raw: string | null, writtenAt: number | null): boolean {
  return setupState(raw, writtenAt) !== "no";
}
