/**
 * cli/running-copy.ts — what a copy of Wavesmith that is already running means for
 * a command: it is older than the build on the disk, or nothing on record leads to it.
 *
 * The build is Next's own id (.next/BUILD_ID), new with every build. The app says in
 * /api/health which one it started from. An app from before that says nothing, so it
 * is an older one too.
 */
import { executableMatches, isAppServer, SUPERVISOR_MARKER, type ProcessIdentity } from "./identity.ts";
import type { ShortDisk } from "./memory-room.ts";

/** What an app that answers on a port says about itself. */
export interface RunningApp {
  build: string | null;
  /** The installer line, which names its folder. Null from an older app. */
  setupCommand: string | null;
  /** What it warns of before a song. Undefined from an older app. */
  shortDisk?: ShortDisk | null;
}

/** Null when the answer is not Wavesmith's. */
export function readRunningApp(health: unknown): RunningApp | null {
  if (!health || typeof health !== "object") return null;
  const { app, mockEngine, build, setupCommand, shortDisk } = health as Record<string, unknown>;
  if (app !== "ok" || typeof mockEngine !== "boolean") return null;
  return {
    build: typeof build === "string" ? build : null,
    setupCommand: typeof setupCommand === "string" ? setupCommand : null,
    ...(shortDisk === undefined ? {} : { shortDisk: shortDisk as ShortDisk | null }),
  };
}

export function isOutdated(app: RunningApp, buildOnDisk: string | null): boolean {
  return app.build === null || app.build !== buildOnDisk;
}

export function outdatedText(port: number): { detail: string; fix: string } {
  return {
    detail: `The Wavesmith that is running on port ${port} is older than the one in this folder. Its page may not work.`,
    fix: "wavesmith start",
  };
}

/** Why an older copy is not restarted now. */
export function restartLater(command: "start" | "open"): string {
  return (
    "Wavesmith has to be restarted, but it is making a song right now, so it was left running.\n" +
    `When the song is done, run: wavesmith ${command}\nTo end it now, and lose that song: wavesmith stop\n`
  );
}

/** A process that listens on 127.0.0.1, and what is certain about it. */
export interface PortListener {
  pid: number;
  /** Wavesmith's app, running in this folder. Only then may its number be shown as one to end. */
  ours: boolean;
  /** It runs in another folder. */
  elsewhere: boolean;
  /**
   * The `wavesmith start` process of this folder above it, when that one is proven (isOpener), and what it
   * started: the app and the engine. Only with it may the command end this process.
   */
  opener?: Seen & { children: Seen[] };
}

/** A process as it was seen. Another one that gets its number later has another start time. */
export interface Seen {
  pid: number;
  startedAt: string;
}

/**
 * The background process of `wavesmith start` of this folder: Node, that runs in this folder, and runs
 * this folder's own cli/main.ts. A file of that name in another folder is another program, whatever
 * folder it runs in. `folder` and `root` with symbolic links resolved.
 */
export function isOpener(input: {
  identity: ProcessIdentity | null;
  folder: string | null;
  root: string;
  realPath: (file: string) => string;
}): boolean {
  const { identity, folder, root, realPath } = input;
  if (!identity || folder !== root || !executableMatches(identity.executable ?? "", SUPERVISOR_MARKER)) return false;
  // A Mac gives one line, where a space in a path looks like the space after it. So every start is tried.
  for (const { index } of identity.command.matchAll(/\/cli\/main\.ts(?=[\0\s](?:__supervise|start)(?:[\0\s]|$))/g)) {
    const until = identity.command.slice(0, index);
    for (const { index: gap } of until.matchAll(/[\0\s](?=\/)/g)) {
      // It is what Node runs, and not a word that another script was given.
      if (!/(^|\/)node(js|-\d+)?$/.test(until.slice(0, gap).replace(/([\0\s]--[^\0\s]+)+$/, ""))) continue;
      if (realPath(`${until.slice(gap + 1)}/${SUPERVISOR_MARKER}`) === `${root}/${SUPERVISOR_MARKER}`) return true;
    }
  }
  return false;
}

/** `folder` and `root` with symbolic links resolved. Null when the folder can't be read. */
export function describeListener(input: {
  pid: number;
  identity: ProcessIdentity | null;
  folder: string | null;
  root: string;
  opener?: PortListener["opener"];
}): PortListener {
  return {
    pid: input.pid,
    ours: input.folder === input.root && input.identity !== null && isAppServer(input.identity),
    elsewhere: input.folder !== null && input.folder !== input.root,
    ...(input.opener ? { opener: input.opener } : {}),
  };
}

/** A Wavesmith that is running without a record that says so. */
export interface LostCopy {
  port: number;
  /** Proven to be this folder's Wavesmith. Empty when that can't be told. */
  pids: number[];
  /** Those of them that `wavesmith start` opened. The command can end these, and treats them as its own. */
  opened: PortListener[];
  /** It runs from another folder. */
  elsewhere: boolean;
  /** Proven to be from this folder, and not opened by `wavesmith start`. */
  byHand: boolean;
  /** It gave no answer in time, so it may be Wavesmith or not. */
  silent: boolean;
}

/** For a copy that the command leaves alone. */
export function lostText({ port, pids, elsewhere, byHand, silent }: Omit<LostCopy, "opened">): { detail: string; fix: string } {
  if (silent) {
    return {
      detail: `The program on port ${port} is not answering. It may be a Wavesmith that is busy or still starting.`,
      fix: "wait a moment, then run: wavesmith status\nIf it stays like this, close that program or restart this computer.",
    };
  }
  const kill = pids.length > 0 ? `end it with: kill ${pids.join(" ")}\nOr restart this computer.` : "restart this computer.";
  return {
    detail:
      `A Wavesmith is running on port ${port}, ` +
      (elsewhere
        ? "from another folder. This command can't stop it."
        : byHand
          ? "and this command has no record of it, so wavesmith stop can't end it. That is normal for a copy that was started another way, for example with pnpm dev."
          : "but the record of it is gone, and it is not certain which folder it runs from. So it was left alone."),
    fix: `if it runs in a Terminal window, press Control-C there. If not, ${kill}`,
  };
}
