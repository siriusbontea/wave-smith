/**
 * lib/setup/status.ts — read the setup progress file for the web UI, and for
 * the server's refusal to start a paid song while setup is running. Whether it
 * is running is decided in cli/setup-running.ts, for the wavesmith command too.
 */

import fs from "node:fs";
import path from "node:path";
import { setupIsRunning } from "@/cli/setup-running";
import { interpretSetup, type SetupView } from "@/lib/setup/progress";

export { STALE_AFTER_MS } from "@/cli/setup-running";

export function readSetupStatus(dataDir: string): SetupView {
  try {
    const file = path.join(/*turbopackIgnore: true*/ dataDir, "setup-progress.json");
    const raw = fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8");
    const view = interpretSetup(raw);
    if (setupIsRunning(raw, fs.statSync(/*turbopackIgnore: true*/ file).mtimeMs)) {
      // Running, although the rest of the file can't be shown.
      return view.running ? view : { running: true, phase: "setup", percent: null, etaSeconds: null, message: "Setting up Wavesmith" };
    }
    if (!view.running) return view;
    // The same words as scripts/mark-setup-stopped.sh.
    return { running: false, phase: "stopped", percent: null, etaSeconds: null, message: "Setup stopped before it finished." };
  } catch {
    return interpretSetup(null);
  }
}
