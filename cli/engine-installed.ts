/**
 * cli/engine-installed.ts — the one rule for "is the music engine installed?",
 * for the app and for the wavesmith command. It is here because the command
 * cannot load files from lib/ (see cli/setup-command.ts).
 *
 * Installed means that the engine's program is there. Its folder .venv alone is
 * not enough: that is also there after an installation that was cut short.
 */
import fs from "node:fs";

export const ENGINE_PROGRAM = ".venv/bin/acestep-api";

/** `exists` is replaced in tests of the command, which have no disk. */
export function engineIsInstalled(
  engineDir: string,
  exists: (file: string) => boolean = (file) => fs.existsSync(/*turbopackIgnore: true*/ file),
): boolean {
  return exists(`${engineDir}/${ENGINE_PROGRAM}`);
}
