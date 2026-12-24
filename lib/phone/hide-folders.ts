/**
 * lib/phone/hide-folders.ts — an error message without the folders of this computer.
 *
 * Messages come from programs that name full paths, and some end with the line that runs
 * the installer again. On a paired phone that line cannot be typed, and a path tells
 * where things are on the computer, often with the account's name.
 */
import os from "node:os";
import { enginePath } from "@/lib/engine/paths";
import { env } from "@/lib/env";
import { setupCommand } from "@/lib/setup/setup-command";

export function hideFolders(text: string): string {
  const folders: [string, string][] = [
    [enginePath(), "the engine's folder"],
    [env.dataDir, "the data folder"],
    [process.cwd(), "Wavesmith's folder"],
    // The same folder as the wavesmith command sees it, when a link leads there.
    [process.env.WAVESMITH_ROOT ?? "", "Wavesmith's folder"],
    [os.homedir(), "~"],
  ];
  return folders
    .filter(([folder]) => folder.length > 1)
    .sort(([a], [b]) => b.length - a.length)
    .reduce(
      (out, [folder, name]) => out.replaceAll(folder, name),
      text.replaceAll(setupCommand(), "./scripts/install.sh (on the computer, in Wavesmith's folder)"),
    );
}
