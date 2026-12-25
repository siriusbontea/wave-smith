/**
 * cli/io.ts — what the command runner asks the machine to do.
 * Tests pass a fake. The real command line uses cli/real-io.ts.
 */

import type { Flags } from "./args.ts";
import type { ProcessIdentity } from "./identity.ts";
import type { ShortDisk } from "./memory-room.ts";
import type { HostedChoice } from "./music-engine.ts";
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
  /** The port is open, and the page answers. In the first second it still refuses everything. */
  waitUntilAnswering(port: number, budgetMs: number): Promise<boolean>;
  listenAddresses(port: number): string[];
  /** What listens on a port at 127.0.0.1, where Wavesmith listens. Null when that can't be told. */
  loopbackListeners(port: number): PortListener[] | null;
  /** Asks what answers on a port. Null when it is not Wavesmith. "silent" when there is no answer in time. */
  runningApp(port: number): Promise<RunningApp | "silent" | null>;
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
  buildPresent(): boolean;
  /** The id of the build on the disk. Null when there is none. */
  buildId(): string | null;
  /** Too little room on the disk that macOS swaps to, by the measured figures. Null when there is enough, or it can't be told. */
  shortDisk(): ShortDisk | null;
  exec(command: string, args: string[]): { code: number };
  spawnSupervisor(extra: Record<string, string>): number | null;
  supervise(flags: Pick<Flags, "noOpen">): Promise<number>;
  signal(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
  openUrl(url: string): void;
  isTty(): boolean;
  /** Waits for a line. Null when there is no answer: the input ended, or could not be read, which is then said. */
  prompt(question: string): string | null;
  sleep(ms: number): void;
  logText(): string | null;
  followLogs(): void;
}
