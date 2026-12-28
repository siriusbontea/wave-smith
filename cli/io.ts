/**
 * cli/io.ts — what the command runner asks the machine to do.
 * Tests pass a fake. The real command line uses cli/real-io.ts.
 */

import type { Flags } from "./args.ts";
import type { ProcessIdentity } from "./identity.ts";
import type { ShortDisk } from "./memory-room.ts";
import type { HostedChoice } from "./music-engine.ts";
import type { GitAnswer } from "./origin.ts";
import type { PortListener, RunningApp } from "./running-copy.ts";

export interface CommandProbe {
  ok: boolean;
  version: string;
}

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  env: Record<string, string | undefined>;
  platform: string;
  home: string;
  root: string;
  stateDir: string;
  uid: number;
  readText(path: string): string | null;
  /** When a file was last written, in milliseconds. Null when it is not there. */
  modifiedAt(path: string): number | null;
  writeText(path: string, data: string): void;
  /** Never stops the command: false when it can't be written, as on a full disk. What was there before is then still there. */
  replaceText(path: string, data: string): boolean;
  remove(path: string): void;
  /** False when something is left in the folder. It then stays. */
  removeIfEmpty(folder: string): boolean;
  exists(path: string): boolean;
  /** What a folder takes on disk. Null when it is not there, or cannot be measured in a reasonable time. */
  folderBytes(folder: string): number | null;
  pidAlive(pid: number): boolean;
  /** Command line and start time, or null when the pid is gone. Not a kill -0 check. */
  processIdentity(pid: number): ProcessIdentity | null;
  /** Exclusive start lock. False means another start holds it. */
  acquireStartLock(): boolean;
  releaseStartLock(): void;
  /** Another `wavesmith start` is at work. */
  startRunning(): boolean;
  /** The port is open, and the page answers. In the first second it still refuses everything. False at once when `pid` ends. */
  waitUntilAnswering(port: number, budgetMs: number, pid: number): Promise<boolean>;
  listenAddresses(port: number): string[];
  /** What listens on a port at 127.0.0.1, where Wavesmith listens. Null when that can't be told. */
  loopbackListeners(port: number): PortListener[] | null;
  /** Asks what answers on a port. Null when it is not Wavesmith. "silent" when there is no answer in time. */
  runningApp(port: number): Promise<RunningApp | "silent" | null>;
  /** The app is making something, or something is waiting for its turn. Null when it doesn't say. */
  songInProgress(port: number): Promise<boolean | null>;
  /** The app is downloading a model. Null when it doesn't say, as one from before this question. */
  downloadInProgress(port: number): Promise<boolean | null>;
  /** With symbolic links resolved. The path itself when it can't be. */
  realPath(file: string): string;
  /**
   * The temporary page of an installation (scripts/setup-ui.sh), which knows how to
   * tell its own from another program. "unproven": that script said why, and left it alone.
   */
  setupPage(): "open" | "none" | "unproven";
  closeSetupPage(): void;
  diskFreeBytes(): number;
  command(name: string): CommandProbe;
  engineHealthy(): Promise<boolean>;
  weightsPresent(): boolean;
  /** The program that keeps the song library loads with the Node that runs the app. */
  libraryLoads(): boolean;
  /** The hosted music engine selected in Settings, or null for this computer. */
  hostedEngine(): HostedChoice | null;
  /** The packages that every start needs. An update or install that was cut short can leave them out. */
  packagesPresent(): boolean;
  buildPresent(): boolean;
  /** The id of the build on the disk. Null when there is none. */
  buildId(): string | null;
  /** Too little room on the disk that macOS swaps to, by the measured figures. Null when there is enough, or it can't be told. */
  shortDisk(): ShortDisk | null;
  exec(command: string, args: string[]): { code: number };
  spawnSupervisor(extra: Record<string, string>): number | null;
  supervise(flags: Pick<Flags, "noOpen">): Promise<number>;
  /** To the process and to the group it leads. */
  signal(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
  /** To that one process. */
  signalOnly(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
  /** One quiet question to git, in the folder of this copy. */
  git(args: string[], env?: Record<string, string>, limitMs?: number): GitAnswer;
  /** A step of an update. What it prints is shown and goes to the log. */
  step(command: string, args: string[], options?: { /** Control-C does not reach it. */ shielded?: boolean }): Promise<{ code: number }>;
  /** A step of an update that was ended is still at work. */
  stepLeft(): boolean;
  appendLog(text: string): void;
  /** False when another update is running. */
  beginUpdate(): boolean;
  /** From here until endUpdate, Control-C and a closed Terminal window end only the step that is running. */
  holdSignals(): void;
  endUpdate(): void;
  updateRunning(): boolean;
  /** This command was started by the app of a running Wavesmith, and would end with it. */
  startedByApp(): boolean;
  /** `wavesmith update` as a process of its own, which outlives the one that started it. */
  spawnUpdate(args: string[]): number | null;
  /** cli/kept-build.ts */
  hasKeptBuild(): boolean;
  keptCommit(): string | null;
  keepBuild(commit: string): boolean;
  putBuildBack(): void;
  dropKeptBuild(): void;
  /** The processes that led to this command, nearest first. */
  ancestors(): number[];
  /** Processes that run the program at this path. Its name alone does not count. */
  programsAt(program: string): { pid: number; startedAt: string }[];
  /** Menu bar apps of Wavesmith at other places than this one: in /Applications, and any that is open. */
  otherMenuBarApps(app: string): string[];
  /** Opens a Mac app without bringing it to the front. */
  openApp(app: string): void;
  openUrl(url: string): void;
  isTty(): boolean;
  /** Waits for a line. Null when there is no answer: the input ended, or could not be read, which is then said. */
  prompt(question: string): string | null;
  sleep(ms: number): void;
  logText(): string | null;
  followLogs(): void;
}
