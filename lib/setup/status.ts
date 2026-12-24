/**
 * lib/setup/status.ts — read the setup progress file for the web UI, and for
 * the server's refusal to start a paid song while setup is running.
 *
 * An installer that is killed, or loses power, never writes "stopped". Every
 * step replaces the file, so a "running" file counts as stopped when it was
 * written before this computer started, or more than STALE_AFTER_MS ago.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { interpretSetup, type SetupView } from "@/lib/setup/progress";

/**
 * Long on purpose. The model download writes every two seconds, but fetching
 * the engine's packages (about 1.2 GB) writes nothing until it is done. Calling
 * a live installer dead could lose a paid song; the reverse only costs a wait.
 */
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

function isStale(writtenAt: number): boolean {
  const now = Date.now();
  // Also far in the future: the clock was changed, so the time proves nothing.
  if (Math.abs(now - writtenAt) > STALE_AFTER_MS) return true;
  // A minute of slack, because the start time is rounded.
  return writtenAt < now - os.uptime() * 1000 - 60_000;
}

export function readSetupStatus(dataDir: string): SetupView {
  try {
    const file = path.join(/*turbopackIgnore: true*/ dataDir, "setup-progress.json");
    const view = interpretSetup(fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
    if (!view.running || !isStale(fs.statSync(/*turbopackIgnore: true*/ file).mtimeMs)) return view;
    // The same words as scripts/mark-setup-stopped.sh.
    return { running: false, phase: "stopped", percent: null, etaSeconds: null, message: "Setup stopped before it finished." };
  } catch {
    return interpretSetup(null);
  }
}
