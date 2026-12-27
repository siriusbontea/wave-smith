/**
 * cli/running-copy.ts — what a copy of Wavesmith that is already running means for
 * a command: it is older than the build on the disk, or nothing on record leads to it.
 *
 * The build is Next's own id (.next/BUILD_ID), new with every build. The app says in
 * /api/health which one it started from. An app from before that says nothing, so it
 * is an older one too.
 */
import { commandHasMarker, isAppServer, SUPERVISOR_MARKER, type ProcessIdentity } from "./identity.ts";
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
    fix: "wavesmith stop, then: wavesmith start",
  };
}

/** A process that listens on 127.0.0.1, and what is certain about it. */
export interface PortListener {
  pid: number;
  /** Wavesmith's app, running in this folder. Only then may its number be shown as one to end. */
  ours: boolean;
  /** It runs in another folder. */
  elsewhere: boolean;
  /** `wavesmith start` opened it, now or before an update. */
  byCommand: boolean;
}

/** `folder` and `root` with symbolic links resolved. Null when the folder can't be read. */
export function describeListener(input: {
  pid: number;
  identity: ProcessIdentity | null;
  folder: string | null;
  root: string;
  /** The commands of the processes that opened it. */
  parents: readonly string[];
}): PortListener {
  return {
    pid: input.pid,
    ours: input.folder === input.root && input.identity !== null && isAppServer(input.identity),
    elsewhere: input.folder !== null && input.folder !== input.root,
    // Node itself, and not a shell or an editor whose command only mentions the file.
    byCommand: input.parents.some((command) => /^\S*node\S*\s/.test(command) && commandHasMarker(command, SUPERVISOR_MARKER)),
  };
}

/** What `wavesmith stop` can't end, because no record says that it is its own. */
export interface LostCopy {
  port: number;
  /** Proven to be this folder's Wavesmith. Empty when that can't be told. */
  pids: number[];
  /** It runs from another folder. */
  elsewhere: boolean;
  /** Proven to be from this folder, and not opened by `wavesmith start`. */
  byHand: boolean;
  /** It gave no answer in time, so it may be Wavesmith or not. */
  silent: boolean;
}

export function lostText({ port, pids, elsewhere, byHand, silent }: LostCopy): { detail: string; fix: string } {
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
          : "but the record of it is gone, so wavesmith stop can't end it. That can happen after an update from an older version."),
    fix: `if it runs in a Terminal window, press Control-C there. If not, ${kill}`,
  };
}
