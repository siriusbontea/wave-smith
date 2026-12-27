/**
 * cli/setup-running.ts — the one rule for "is setup running?", for the app and
 * for the wavesmith command. It is here because the command cannot load files
 * from lib/ (see cli/setup-command.ts).
 *
 * An installer that is killed, or loses power, never writes "stopped". Every
 * step replaces the file, so a "running" file counts as stopped when it was
 * written before this computer started, or more than STALE_AFTER_MS ago.
 */
import os from "node:os";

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

/** `raw`: the text of setup-progress.json. `writtenAt`: when the file was last written, in ms. Null when there is none. */
export function setupIsRunning(raw: string | null, writtenAt: number | null): boolean {
  if (raw === null || writtenAt === null) return false;
  try {
    const value = JSON.parse(raw) as { running?: unknown } | null;
    return value?.running === true && !isStale(writtenAt);
  } catch {
    return false;
  }
}
