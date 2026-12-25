/**
 * cli/setup-command.ts — the one line to type in Terminal to get missing
 * models and tools. It is the installed copy's own installer. Run from inside a
 * copy, it works on that copy: it updates one without local changes, fetches only
 * what is missing, and deletes no songs or models.
 *
 * Not scripts/setup.sh, which is one step of it. That step expects Homebrew and
 * Node on the PATH, where a new Terminal may not have them, and it neither closes
 * the setup page a failed run leaves on port 3000 nor builds the menu bar app.
 *
 * A running copy has to be stopped first. The texts around the line say so.
 *
 * The app imports it through lib/setup/setup-command.ts. It is here because the
 * wavesmith command cannot load files from lib/ without a warning from Node.
 */
import os from "node:os";

/** A path as it is typed in a shell. "~" also keeps the account's name out of a message that a paired phone may see. */
export function shellPath(target: string, home = os.homedir()): string {
  const quote = (text: string) => (/^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);
  return target.startsWith(`${home}/`) ? `~/${quote(target.slice(home.length + 1))}` : quote(target);
}

/** The app is always started from the folder it is installed in (lib/db/index.ts). */
export function setupCommand(root = process.cwd(), home = os.homedir()): string {
  return `cd ${shellPath(root, home)} && ./scripts/install.sh`;
}
