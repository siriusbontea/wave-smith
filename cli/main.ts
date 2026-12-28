/**
 * cli/main.ts — `wavesmith`.
 * `__supervise` is the background process. The installer uses `__menu-bar` to build the menu bar
 * app, and the other two to note what the build was made from. Every other word is a command.
 */

import { noteBuild, notePackagesChange } from "./built-from.ts";
import { menuWords } from "./menu-words.ts";
import { realIo } from "./real-io.ts";
import { run } from "./run.ts";
import { supervise } from "./supervise.ts";
import { refreshMenuBar } from "./update.ts";

const argv = process.argv.slice(2);
// Who started this may be gone before it is done, as when an update stops the app that asked for it.
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
if (argv[0] === "__supervise") {
  await supervise({ noOpen: process.env.WAVESMITH_NO_OPEN === "1" });
} else if (argv[0] === "__menu-bar") {
  process.exit((await refreshMenuBar(realIo(), { create: true })) ? 0 : 1);
} else if (argv[0] === "__built") {
  noteBuild(realIo(), true);
} else if (argv[0] === "__packages-change") {
  notePackagesChange(realIo());
} else {
  const fromMenu = process.env.WAVESMITH_FROM_MENU === "1";
  delete process.env.WAVESMITH_FROM_MENU;
  const io = realIo();
  const { stdout, stderr } = io;
  // Not what a program reads, or what an update keeps for Terminal.
  if (fromMenu && argv[0] !== "update") Object.assign(io, { stdout: (text: string) => stdout(menuWords(text)), stderr: (text: string) => stderr(menuWords(text)) });
  const code = await run(argv, io);
  process.exit(code);
}
