/**
 * lib/setup/setup-command.ts — the one line to type in Terminal to get missing
 * models. It is the installed copy's own setup script, the one README.md and
 * `wavesmith doctor` name: safe to run again, and it fetches only what is missing.
 */
import os from "node:os";

/** The app is always started from the folder it is installed in (lib/db/index.ts). */
export function setupCommand(root = process.cwd(), home = os.homedir()): string {
  const quote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);
  // "~" also keeps the account's name out of a message that a paired phone may see.
  const folder = root.startsWith(`${home}/`) ? `~/${quote(root.slice(home.length + 1))}` : quote(root);
  return `cd ${folder} && ./scripts/setup.sh`;
}
