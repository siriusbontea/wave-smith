/**
 * cli/run.ts — wavesmith commands.
 * Start refuses a second copy, and restarts one that is older than the build on the
 * disk. Update (cli/update.ts) and uninstall leave songs in place unless uninstall is
 * told to delete them.
 */

import fs from "node:fs";
import { parseArgs, type Flags } from "./args.ts";
import { doctorChecks, doctorFailed, formatDoctor, type DoctorInput } from "./doctor.ts";
import { engineIsInstalled } from "./engine-installed.ts";
import { folderProblem, loadEnv, readEnvFiles } from "./envfile.ts";
import { builtFrom, noteBuild, packagesFit, unfinished } from "./built-from.ts";
import { APP_MARKER, ENGINE_MARKER, SUPERVISOR_MARKER, commandHasMarker, isAppServer, isOurProcess, isUnprovenLinuxStart, isUnprovenLocalStart } from "./identity.ts";
import type { CliIo } from "./io.ts";
import { renderLaunchAgent } from "./launchd.ts";
import { decideStart, parsePid, portFrom, serializePid, type PidRecord } from "./pid.ts";
import { lastLines, planUninstall, resolveConfiguredDir, stripWavesmithPath } from "./plans.ts";
import { restartLater, underWay } from "./busy.ts";
import { isOutdated, lostText, outdatedText, type LostCopy, type PortListener, type Seen } from "./running-copy.ts";
import { setupCommand } from "./setup-command.ts";
import { setupState, type SetupState } from "./setup-running.ts";
import { cacheFolders, sizeText, uninstallReport } from "./uninstall-report.ts";
import { checkForUpdate, finishCutShort, update, wasCutShort, type UpdateParts } from "./update.ts";
import { checkoutBlocksUninstall, classifyDelete, deleteClassifyEnv, resolveForDelete } from "./uninstall-guard.ts";

export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    io.stdout(parsed.message.endsWith("\n") ? parsed.message : `${parsed.message}\n`);
    return parsed.exitCode;
  }
  // Its packages may be missing, and it installs them.
  if (parsed.command === "start" && wasCutShort(io)) return start(io, parsed.flags);
  // stop, update, logs and uninstall need no package to run, and neither does the answer for programs.
  if ((["start", "open", "status", "doctor"] as string[]).includes(parsed.command) && !parsed.flags.json && !io.packagesPresent()) {
    if (parsed.command === "status" && io.updateRunning()) return status(io, false);
    if (!isBeingUpdated(io)) io.stderr(`Parts of Wavesmith are missing, because its last update or install has not finished. Your songs are safe.\nFix: run the installer again: ${setupCommand(io.root, io.home)}\n`);
    return 1;
  }
  switch (parsed.command) {
    case "start":
      return start(io, parsed.flags);
    case "stop":
      return stopNow(io);
    case "status":
      return status(io, parsed.flags.json);
    case "open":
      return open(io, parsed.flags);
    case "update":
      return parsed.flags.check ? checkForUpdate(io, parsed.flags) : update(io, parsed.flags, updateParts(parsed.flags));
    case "doctor":
      return doctor(io, parsed.flags);
    case "logs":
      return logs(io, parsed.flags.follow);
    case "uninstall":
      return uninstall(io, parsed.flags);
    case "login":
      return login(io, parsed.rest);
    case "help":
      return 0;
    default:
      return 1;
  }
}

/** Said here when it is so. Then nothing else can be started. */
function isBeingUpdated(io: CliIo): boolean {
  if (!io.updateRunning()) return false;
  io.stderr(
    "Wavesmith is being updated right now. The update ends by itself, and starts Wavesmith again if it was running.\n" +
      "To see how far it is: wavesmith logs -f\n",
  );
  return true;
}

function pidPath(io: CliIo): string {
  return `${io.stateDir}/wavesmith.pid`;
}

function dataDir(io: CliIo): string {
  return resolveConfiguredDir(io.root, envFiles(io), "DATA_DIR", "data", io.env);
}

function envFiles(io: CliIo): string[] {
  return readEnvFiles(io.root, io.readText);
}

/** True when a folder is written in a way that leaves open where the songs are. */
function blockedByFolder(io: CliIo): boolean {
  const problem = folderProblem(loadEnv(envFiles(io), io.env));
  if (problem) io.stderr(`${problem}\n`);
  return problem !== null;
}

function libraryProblem(io: CliIo): string {
  return (
    `The song library does not open with this Node (${process.version}). It was built for another Node, or not completely installed.\n` +
    `Fix: ${installerLine(io)}\n`
  );
}

function appUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

const NO_RECORD: Omit<PidRecord, "port"> = {
  supervisorPid: 0, enginePid: null, appPid: null, startedAt: "", engineStartedAt: null, appStartedAt: null,
};

interface OwnedProcess {
  pid: number;
  startedAt: string;
  marker: string;
}

function matches(io: CliIo, pid: number, startedAt: string, marker: string): boolean {
  return isOurProcess({
    expectedStartedAt: startedAt,
    marker,
    actual: io.processIdentity(pid),
  });
}

function supervisorMatches(io: CliIo, record: PidRecord | null): boolean {
  if (!record) return false;
  return matches(io, record.supervisorPid, record.startedAt, SUPERVISOR_MARKER);
}

/** Verified processes only. A stale pid is left out and must not be signalled. */
function ownedProcesses(io: CliIo, record: PidRecord | null): OwnedProcess[] {
  if (!record) return [];
  const out: OwnedProcess[] = [];
  const push = (pid: number | null, startedAt: string | null, marker: string) => {
    if (!pid || !startedAt) return;
    if (!matches(io, pid, startedAt, marker)) return;
    out.push({ pid, startedAt, marker });
  };
  push(record.supervisorPid, record.startedAt, SUPERVISOR_MARKER);
  push(record.enginePid, record.engineStartedAt, ENGINE_MARKER);
  push(record.appPid, record.appStartedAt, APP_MARKER);
  return out;
}

/** Recorded pids that look like Wavesmith, but the record can't prove it. `zone`: the time zone is why. */
interface Unproven {
  pids: number[];
  zone: boolean;
}

function unprovenPids(io: CliIo, record: PidRecord | null): Unproven {
  const unproven: Unproven = { pids: [], zone: false };
  if (!record) return unproven;
  const rows: [number | null, string | null, string][] = [
    [record.supervisorPid, record.startedAt, SUPERVISOR_MARKER],
    [record.enginePid, record.engineStartedAt, ENGINE_MARKER],
    [record.appPid, record.appStartedAt, APP_MARKER],
  ];
  for (const [pid, expectedStartedAt, marker] of rows) {
    if (!pid || !expectedStartedAt) continue;
    const input = { expectedStartedAt, marker, actual: io.processIdentity(pid) };
    const zone = isUnprovenLocalStart(input);
    if (!zone && !isUnprovenLinuxStart(input)) continue;
    unproven.pids.push(pid);
    unproven.zone ||= zone;
  }
  return unproven;
}

function unprovenMessage({ pids, zone }: Unproven): string {
  if (!zone) {
    return (
      "Wavesmith may still be running.\n" +
      `Process ${pids.join(", ")} looks like it, but Wavesmith can't be sure that it is its own, so it was left alone.\n` +
      `Fix: if you know that it is Wavesmith, end it: kill ${pids.join(" ")}\nThen run: wavesmith start\n`
    );
  }
  return (
    "Wavesmith may still be running.\n" +
    "It was started by an older version, and this computer's time zone has changed since. " +
    `Wavesmith can't be sure process ${pids.join(", ")} is its own, so nothing was stopped or removed.\n` +
    "Fix: change the time zone back to what it was, then run: wavesmith stop\n" +
    `If you can't, and you know that it is Wavesmith, end it: kill ${pids.join(" ")}\nThen run: wavesmith start\n`
  );
}

/**
 * The processes that the record can't prove and that nothing else proves either. When the process on the
 * port is this folder's app below a proven `wavesmith start`, that proof counts for these two and for what
 * they started, as for a copy without a record. A process beside them stays unproven, and then all do.
 */
async function unprovenLeft(io: CliIo, record: PidRecord | null): Promise<Unproven> {
  const unproven = unprovenPids(io, record);
  if (unproven.pids.length === 0) return unproven;
  const lost = await lostCopy(io, record);
  const proven = (lost?.opened ?? []).flatMap(({ pid, opener }) => [pid, ...(opener ? [opener.pid, ...opener.children.map((child) => child.pid)] : [])]);
  return unproven.pids.every((pid) => proven.includes(pid)) ? { pids: [], zone: false } : unproven;
}

/** True when the command has to end here, because an older copy may still be running. */
async function blockedByUnproven(io: CliIo): Promise<boolean> {
  const unproven = await unprovenLeft(io, parsePid(io.readText(pidPath(io))));
  if (unproven.pids.length === 0) return false;
  io.stderr(unprovenMessage(unproven));
  return true;
}

function setup(io: CliIo): SetupState {
  const file = `${dataDir(io)}/setup-progress.json`;
  return setupState(io.readText(file), io.modifiedAt(file), (pid) => io.processIdentity(pid)?.startedAt ?? null);
}

function demoMode(io: CliIo): boolean {
  const value = loadEnv(envFiles(io), io.env).MOCK_ENGINE;
  return value === "1" || value?.toLowerCase() === "true";
}

function engineDir(io: CliIo): string {
  return resolveConfiguredDir(io.root, envFiles(io), "ENGINE_DIR", "engine/ACE-Step-1.5", io.env);
}

function engineInstalled(io: CliIo): boolean {
  return engineIsInstalled(engineDir(io), (file) => io.exists(file));
}

/** The same line as in the app. The installer stops a running Wavesmith itself. */
function installerLine(io: CliIo): string {
  return setupCommand(io.root, io.home);
}

/** The page of a setup is open where Wavesmith would be. Null when it is not. */
function setupPageLeft(io: CliIo, port: number): string | null {
  if (io.listenAddresses(port).length === 0) return null;
  const page = io.setupPage();
  if (page === "none") return null;
  // The script behind setupPage has said what to do.
  if (page === "unproven") return "";
  const running = setup(io) !== "no";
  return (
    (running
      ? `Wavesmith is being set up, and the setup page is open on port ${port}.\n` +
        "Fix: wait until the installer has finished, then run: wavesmith start\n" +
        "If the installer is no longer running: "
      : `The page of a setup that did not finish is still open on port ${port}.\nFix: `) +
    "wavesmith stop, then: wavesmith start\n" +
    `To finish the setup: ${installerLine(io)}\n`
  );
}

type Answer = Awaited<ReturnType<CliIo["runningApp"]>>;

/** Our running copy is older than the build on the disk. False when it does not answer. */
function isOldBuild(io: CliIo, app: Answer): boolean {
  return app !== null && app !== "silent" && isOutdated(app, io.buildId());
}

async function runsOldBuild(io: CliIo, port: number): Promise<boolean> {
  return isOldBuild(io, await io.runningApp(port));
}

/** The line that the app in this folder shows. It names its folder with links resolved. */
function isOwnSetupLine(io: CliIo, line: string): boolean {
  const homes = [io.home, io.realPath(io.home)];
  return [io.root, io.realPath(io.root)].some((root) => homes.some((home) => line === setupCommand(root, home)));
}

/**
 * A Wavesmith on the port that nothing on record leads to, or a program there that does not answer.
 * What `wavesmith start` opened is in `opened`, and is as good as one on record.
 */
async function lostCopy(io: CliIo, record: PidRecord | null): Promise<LostCopy | null> {
  if (ownedProcesses(io, record).length > 0) return null;
  const port = record?.port ?? portFrom(io.env);
  const addresses = io.listenAddresses(port);
  if (addresses.length === 0) return null;
  const listeners = io.loopbackListeners(port);
  const ours = listeners?.filter((listener) => listener.ours) ?? [];
  if (ours.length > 0) {
    // The process proves it, so there is no answer to wait for.
    const opened = ours.filter((listener) => listener.opener);
    return { port, pids: ours.map((listener) => listener.pid), opened, elsewhere: false, byHand: opened.length === 0, silent: false };
  }
  const app = await io.runningApp(port);
  const other = listeners?.every((listener) => listener.elsewhere) ?? false;
  if (app === "silent") {
    // Wavesmith listens on 127.0.0.1 only.
    return addresses.includes("127.0.0.1") ? { port, pids: [], opened: [], elsewhere: other, byHand: false, silent: true } : null;
  }
  if (!app) return null;
  const elsewhere = other || (app.setupCommand !== null && !isOwnSetupLine(io, app.setupCommand));
  return { port, pids: [], opened: [], elsewhere, byHand: false, silent: false };
}

const asMessage = ({ detail, fix }: { detail: string; fix: string }, then = "") => `${detail}\nFix: ${fix}\n${then}`;

interface StartOptions {
  /** Where the copy that was ended ran. Else PORT, or 3000. */
  port?: number;
  /** The word that was typed. */
  command?: "start" | "open";
  /** An older copy was ended by this start already. */
  restarted?: boolean;
  /** This is a step of an update. */
  inUpdate?: boolean;
}

async function start(io: CliIo, flags: Flags, options: StartOptions = {}): Promise<number> {
  const updating = () => !options.inUpdate && isBeingUpdated(io);
  if (updating()) return 1;
  if (!options.inUpdate && wasCutShort(io) && (await nothingRuns(io, options.port ?? portFrom(io.env)))) {
    // In the foreground this process is Wavesmith itself, so it is started below.
    const ended = await finishCutShort(io, updateParts(flags), flags.foreground ? null : (options.port ?? portFrom(io.env)));
    if (ended === null) {
      if (!updating()) io.stderr("Wavesmith could not be started.\nFix: wait a moment, then run: wavesmith start\n");
      return 1;
    }
    if (!flags.foreground || ended.status === "failed") return ended.runs ? 0 : 1;
  }
  if (!io.acquireStartLock()) {
    io.stderr("Wavesmith is already starting.\nFix: wait a moment, then run wavesmith status\n");
    return 1;
  }
  try {
    // Again: an update that begins now waits for this lock, so only one of the two goes on.
    if (updating()) return 1;
    return await startLocked(io, flags, options);
  } finally {
    io.releaseStartLock();
  }
}

/** Nothing that could be this copy, and nothing else on its port. A start says of anything else what it is. */
async function nothingRuns(io: CliIo, port: number): Promise<boolean> {
  const record = parsePid(io.readText(pidPath(io)));
  return ownedProcesses(io, record).length === 0 && unprovenPids(io, record).pids.length === 0 && io.listenAddresses(port).length === 0;
}

/** Ends an older copy and starts the one on the disk, unless something would be lost. */
async function restart(io: CliIo, flags: Flags, options: StartOptions, port: number, why: string): Promise<number> {
  const { command = "start" } = options;
  const waits = await underWay(io, port, setup(io));
  if (waits) {
    io.stderr(restartLater(waits, command, installerLine(io)));
    return 1;
  }
  io.stdout(`${why} Restarting it.\n`);
  if ((await stopCopy(io, { quiet: true })) !== 0) return 1;
  return startLocked(io, flags, { ...options, port, restarted: true });
}

/** For a copy that works, while newer files wait beside it. Empty when nothing proves that. */
function unfinishedLine(io: CliIo): string {
  return !io.updateRunning() && unfinished(io, true) ? "The last update did not finish. To finish it: wavesmith update\n" : "";
}

const UPDATED_UNDERNEATH = "Wavesmith was updated while it was running.";

async function startLocked(io: CliIo, flags: Flags, options: StartOptions): Promise<number> {
  if (await blockedByUnproven(io)) return 1;
  const record = parsePid(io.readText(pidPath(io)));
  // The record of a copy that only its process proves still knows the port.
  const byProcess = unprovenPids(io, record).pids.length > 0;
  const port = options.port ?? (byProcess && record ? record.port : portFrom(io.env));
  const ours = supervisorMatches(io, record);
  if (record && !ours) {
    if (ownedProcesses(io, record).length > 0 && !options.restarted) {
      return restart(io, flags, options, record.port, "Part of an earlier Wavesmith was still running.");
    }
    if (!byProcess) io.remove(pidPath(io));
  }
  if (!ours) {
    const left = setupPageLeft(io, port);
    if (left !== null) {
      io.stderr(left);
      return 1;
    }
  }
  // A copy that was ended just now ran beside whatever has this port on another address, and can again.
  const returns = options.restarted === true || options.inUpdate === true;
  const decision = decideStart({
    record: ours ? record : null,
    supervisorAlive: ours,
    listeners: io.listenAddresses(port).filter((address) => !returns || address === "127.0.0.1"),
    port,
  });
  const already = async (at: number) => {
    if (!options.restarted && (await runsOldBuild(io, at))) return restart(io, flags, options, at, UPDATED_UNDERNEATH);
    io.stdout(`Wavesmith is already running at ${appUrl(at)}\n${unfinishedLine(io)}`);
    if (!flags.noOpen) io.openUrl(appUrl(at));
    return 0;
  };
  if (decision.action === "already") return already(decision.port);
  if (decision.action === "refuse") {
    const lost = await lostCopy(io, { ...NO_RECORD, port });
    if (lost && lost.opened.length > 0) return already(port);
    if (lost) {
      io.stderr(asMessage(lostText(lost), lost.silent ? "" : "Then run: wavesmith start\n"));
      return 1;
    }
    io.stderr(`${decision.message}\nFix: ${decision.fix}\n`);
    return 1;
  }

  if (blockedByFolder(io)) return 1;
  if (!io.libraryLoads()) {
    io.stderr(libraryProblem(io));
    return 1;
  }
  const mock = demoMode(io);
  const engineReady = engineInstalled(io);
  const setupIsRunning = setup(io) !== "no";
  // Not a reason to refuse: a hosted engine can only be chosen inside the app.
  if (!mock && !engineReady && !setupIsRunning && !io.hostedEngine()) {
    io.stderr(
      "The music engine is not installed yet, so songs can't be made on this computer.\n" +
        `Fix: ${installerLine(io)}\nOr choose a hosted music engine in Settings.\n`,
    );
  }
  if (io.env.WAVESMITH_SKIP_BUILD !== "1") {
    const code = buildFirst(io, options.inUpdate === true);
    if (code !== 0) return code;
  }
  if (flags.foreground) return await io.supervise({ noOpen: flags.noOpen });
  const pid = io.spawnSupervisor({
    PORT: String(port),
    WAVESMITH_NO_OPEN: flags.noOpen ? "1" : "0",
    WAVESMITH_SKIP_ENGINE: mock || !engineReady ? "1" : "0",
    WAVESMITH_STATE_DIR: io.stateDir,
    WAVESMITH_ROOT: io.root,
  });
  if (!pid) {
    io.stderr("Couldn't start Wavesmith in the background.\nFix: run wavesmith doctor\n");
    return 1;
  }
  const ready = await io.waitUntilAnswering(port, 120_000, pid);
  if (!ready) {
    if (!io.pidAlive(pid)) {
      io.stderr("Wavesmith ended before it was ready. If you did not stop it, see why: wavesmith logs\n");
      return 1;
    }
    io.stderr("Wavesmith is still starting.\nFix: run wavesmith logs\n");
    return 1;
  }
  io.stdout(`Wavesmith is ready at ${appUrl(port)}\n`);
  return 0;
}

/** Builds when there is no build, or one that is proven to be older than the files. An update decides that itself. */
function buildFirst(io: CliIo, inUpdate: boolean): number {
  const made = builtFrom(io);
  const older = made.status === "older" && !inUpdate;
  if (made.status !== "none" && !older) return 0;
  io.stdout(older ? "The files are newer than the build, so Wavesmith is built first. This takes a minute.\n" : "Building Wavesmith. This takes a minute.\n");
  try {
    // The way back for wavesmith update, when this one can't be built.
    if (older && made.commit && !io.hasKeptBuild()) io.keepBuild(made.commit);
  } catch (error) {
    io.stderr(`${(error as Error).message}\n`);
  }
  const built = io.exec("pnpm", ["build"]);
  if (built.code === 0) {
    noteBuild(io, packagesFit(io));
    return 0;
  }
  io.stderr(
    !inUpdate && (older || io.hasKeptBuild())
      ? `The build failed.\nFix: wavesmith update\nIt installs what is missing. If that does not work either, it goes back to the version from before, when that one is known.\n`
      : "The build failed.\nFix: run wavesmith doctor\n",
  );
  return built.code || 1;
}

/** False when a page is left that may not be ours. */
function closeSetupPage(io: CliIo): boolean {
  const page = io.setupPage();
  if (page === "open") {
    io.closeSetupPage();
    io.stdout("The setup page is closed.\n");
  }
  return page !== "unproven";
}

/** As long as a start may take: a build, and then up to 2 minutes for the page. */
const START_WAIT_SECONDS = 240;

/**
 * `wavesmith stop`. A start that is under way is waited for until there is something to end, because it
 * would open Wavesmith after "not running" was said. An update opens it again too, and takes a new version
 * that ends for one that does not work, so nothing is stopped below it.
 */
async function stopNow(io: CliIo): Promise<number> {
  if (isBeingUpdated(io)) return 1;
  const recorded = () => ownedProcesses(io, parsePid(io.readText(pidPath(io)))).length > 0;
  const underWay = () => io.startRunning() && !recorded();
  if (underWay()) {
    io.stdout("Wavesmith is starting. It is stopped as soon as that is possible. To leave it running, press Control-C.\n");
    for (let i = 0; i < START_WAIT_SECONDS * 2 && underWay(); i += 1) io.sleep(500);
    if (underWay()) {
      io.stderr("Wavesmith is still starting, so it was not stopped.\nFix: wait a moment, then run: wavesmith stop\n");
      return 1;
    }
  }
  return stop(io);
}

async function stop(io: CliIo): Promise<number> {
  const pageGone = closeSetupPage(io);
  const code = await stopCopy(io);
  return pageGone ? code : 1;
}

/** The app itself, below the pnpm on record. Only what `wavesmith start` opened, and proven right now. */
function provenApps(io: CliIo, listeners: readonly PortListener[]): Seen[] {
  return listeners.flatMap(({ pid, ours, opener }) => {
    const identity = ours && opener ? io.processIdentity(pid) : null;
    return identity && isAppServer(identity) ? [{ pid, startedAt: identity.startedAt }] : [];
  });
}

const isStill = (io: CliIo, { pid, startedAt }: Seen) => io.processIdentity(pid)?.startedAt === startedAt;

/** Waits until none of them is left. False when one still is after 5 seconds. */
function waitForEnd(io: CliIo, seen: readonly Seen[]): boolean {
  for (let i = 0; i < 25; i += 1) {
    if (!seen.some((process) => isStill(io, process))) return true;
    io.sleep(200);
  }
  return !seen.some((process) => isStill(io, process));
}

/** They were asked to end. What does not is ended, so that the port is free for the next start. */
function endFor(io: CliIo, seen: readonly Seen[], port: number): boolean {
  if (waitForEnd(io, seen)) return true;
  for (const process of seen) if (isStill(io, process)) io.signalOnly(process.pid, "SIGKILL");
  if (waitForEnd(io, seen)) return true;
  io.stderr(`The Wavesmith on port ${port} has not ended yet.\nFix: wait a moment, then run: wavesmith stop\n`);
  return false;
}

const ENGINE_PORT = 8001;
/** The next engine can't start while the one before has its port. After this the command goes on, and says so. */
const ENGINE_WAIT_SECONDS = 30;

/** A copy without a record, that `wavesmith start` opened. Its opener is asked, and ends the app and the engine in its own way. */
function endOpened(io: CliIo, { port, opened }: LostCopy): boolean {
  const apps = provenApps(io, opened);
  const openers = opened.flatMap(({ opener }) => (opener ? [opener] : []));
  const children = openers.flatMap((opener) => opener.children);
  const hadEngine = children.some(({ pid }) => commandHasMarker(io.processIdentity(pid)?.command ?? "", ENGINE_MARKER));
  for (const opener of openers) if (matches(io, opener.pid, opener.startedAt, SUPERVISOR_MARKER)) io.signalOnly(opener.pid, "SIGTERM");
  if (!endFor(io, [...openers, ...apps], port)) return false;
  // The engine is asked by its opener only, and not signalled from here.
  const engineLeft = () => children.some((child) => isStill(io, child)) || (hadEngine && io.listenAddresses(ENGINE_PORT).length > 0);
  if (!engineLeft()) return true;
  io.stdout(`Waiting for the music engine to end, for up to ${ENGINE_WAIT_SECONDS} seconds.\n`);
  for (let i = 0; i < ENGINE_WAIT_SECONDS * 5 && engineLeft(); i += 1) io.sleep(200);
  if (engineLeft()) io.stdout("The music engine from before has not ended yet. If songs can't be made later, type: wavesmith stop, then: wavesmith start\n");
  return true;
}

async function stopCopy(io: CliIo, { quiet = false } = {}): Promise<number> {
  const record = parsePid(io.readText(pidPath(io)));
  const targets = ownedProcesses(io, record);
  if (targets.length === 0) {
    if (await blockedByUnproven(io)) return 1;
    const lost = await lostCopy(io, record);
    if (lost && lost.opened.length > 0) {
      if (!endOpened(io, lost)) return 1;
      const left = unprovenPids(io, record);
      if (left.pids.length > 0) {
        io.stderr(unprovenMessage(left));
        return 1;
      }
      io.remove(pidPath(io));
      if (!quiet) io.stdout("Wavesmith stopped.\n");
      return 0;
    }
    io.remove(pidPath(io));
    if (lost && !lost.elsewhere) {
      io.stderr(asMessage(lostText(lost)));
      return 1;
    }
    if (!quiet) io.stdout(lost?.silent ? `No Wavesmith from this folder is running.\n${lostText(lost).detail}\n` : "Wavesmith is not running.\n");
    return 0;
  }
  const port = record?.port ?? portFrom(io.env);
  // Looked at before: once its parents are gone, nothing shows any more that the app is one of them.
  const apps = provenApps(io, io.loopbackListeners(port) ?? []);
  for (const target of targets) io.signal(target.pid, "SIGTERM");
  for (let i = 0; i < 25; i += 1) {
    if (targets.every((target) => !io.pidAlive(target.pid))) break;
    io.sleep(200);
  }
  for (const target of targets) {
    if (!io.pidAlive(target.pid)) continue;
    if (!matches(io, target.pid, target.startedAt, target.marker)) continue;
    io.signal(target.pid, "SIGKILL");
  }
  // The part that stopped has passed the word on. What is still there and not proven stays on record.
  let left = unprovenPids(io, record);
  for (let i = 0; i < 25 && left.pids.length > 0; i += 1) {
    io.sleep(200);
    left = unprovenPids(io, record);
  }
  if (record && left.pids.length > 0) {
    io.writeText(pidPath(io), serializePid(record));
    io.stderr(unprovenMessage(left));
    return 1;
  }
  if (!endFor(io, apps, port)) return 1;
  io.remove(pidPath(io));
  if (!quiet) io.stdout("Wavesmith stopped.\n");
  return 0;
}

/** For the installer and other programs. "partly": some of its processes are left. "unsure": one may be running that is not proven to be this copy. */
type CopyState = "running" | "older" | "partly" | "unsure" | "updating" | "stopped";

async function status(io: CliIo, json: boolean): Promise<number> {
  const record = parsePid(io.readText(pidPath(io)));
  let port = record?.port ?? portFrom(io.env);
  const tell = (state: CopyState, text: string) => {
    io.stdout(json ? `${JSON.stringify({ state, port, ...(busy === undefined ? {} : { busy }) })}\n` : text);
    return 0;
  };
  /** What the installer waits for before it stops this copy. */
  let busy: Awaited<ReturnType<typeof underWay>> | undefined;
  if (!supervisorMatches(io, record)) {
    if (io.updateRunning()) return tell("updating", "Wavesmith is being updated.\nTo see how far it is: wavesmith logs -f\n");
    const unproven = await unprovenLeft(io, record);
    if (unproven.pids.length > 0) return tell("unsure", unprovenMessage(unproven));
    const lost = await lostCopy(io, record);
    if (lost && lost.opened.length === 0) return tell(lost.elsewhere ? "stopped" : "unsure", asMessage(lostText(lost)));
    if (!lost) {
      // What is left of one that lost its first process is ended by stop, and by the next start.
      return ownedProcesses(io, record).length > 0
        ? tell("partly", "Only a part of Wavesmith is still running.\nTo restart it: wavesmith start\nTo end it: wavesmith stop\n")
        : tell("stopped", "Wavesmith is not running.\nTo start it: wavesmith start\n");
    }
    port = lost.port;
  }
  const listen = io.listenAddresses(port);
  const app = listen.length > 0 ? await io.runningApp(port) : null;
  const old = isOldBuild(io, app);
  if (json) busy = await underWay(io, port, setup(io));
  // The menu bar app shows the first line only. An older installer looks for "Wavesmith is running." in it.
  return tell(
    old ? "older" : "running",
    `${old ? "An older Wavesmith is running." : "Wavesmith is running."}${app === "silent" ? " It is not answering at the moment." : ""}\n` +
      `App    ${appUrl(port)}\n` +
      (listen.length === 0 ? "The app port is not open yet.\n" : `Listening on ${listen.join(", ")}.\n`) +
      (old ? asMessage(outdatedText(port)) : unfinishedLine(io)),
  );
}

async function open(io: CliIo, flags: Flags): Promise<number> {
  const record = parsePid(io.readText(pidPath(io)));
  let port = record?.port ?? portFrom(io.env);
  if (!supervisorMatches(io, record)) {
    if (await blockedByUnproven(io)) return 1;
    const lost = await lostCopy(io, record);
    if (!lost || lost.opened.length === 0) {
      io.stderr(lost ? asMessage(lostText(lost)) : "Wavesmith is not running.\nFix: wavesmith start\n");
      return 1;
    }
    port = lost.port;
  }
  // The start opens the page when it answers.
  if (await runsOldBuild(io, port)) return start(io, { ...flags, noOpen: false }, { port, command: "open" });
  io.openUrl(appUrl(port));
  io.stdout(`Opening ${appUrl(port)}\n`);
  return 0;
}

function updateParts(flags: Flags): UpdateParts {
  return {
    stop: async (io, quiet) => (await (quiet ? stopCopy(io, { quiet }) : stop(io))) === 0,
    start: async (io, port) => (await start(io, { ...flags, foreground: false }, { port, inUpdate: true })) === 0,
    libraryProblem,
    setup,
    async olderCopy(io) {
      const record = parsePid(io.readText(pidPath(io)));
      const lost = supervisorMatches(io, record) ? null : await lostCopy(io, record);
      const port = supervisorMatches(io, record) ? record!.port : lost && lost.opened.length > 0 ? lost.port : null;
      return port !== null && (await runsOldBuild(io, port)) ? port : null;
    },
    async findRunning(io) {
      if (await blockedByUnproven(io)) return "unproven";
      const record = parsePid(io.readText(pidPath(io)));
      const lost = await lostCopy(io, record);
      if (lost && !lost.elsewhere && lost.opened.length === 0) {
        // Its page would lose the files it is made of.
        io.stderr(asMessage(lostText(lost), lost.silent ? "" : "Then run: wavesmith update\n"));
        return lost.silent ? "copy-silent" : lost.byHand ? "copy-by-hand" : "copy-unsure";
      }
      if (lost && lost.opened.length > 0) return lost.port;
      return record && ownedProcesses(io, record).length > 0 ? record.port : null;
    },
  };
}

async function doctor(io: CliIo, flags: Flags): Promise<number> {
  // Only here: it needs a package, and stop and update must run without any.
  const { inspectGrokBuild } = await import("./grok-build.ts");
  const commands = {
    brew: io.command("brew"),
    node: io.command("node"),
    pnpm: io.command("pnpm"),
    uv: io.command("uv"),
    ffmpeg: io.command("ffmpeg"),
    python312: io.command("python3.12"),
    git: io.command("git"),
  };
  const record = parsePid(io.readText(pidPath(io)));
  const found = await lostCopy(io, record);
  // One that wavesmith start opened needs no record.
  const lost = found && found.opened.length > 0 ? null : found;
  const appRunning = supervisorMatches(io, record) || (found !== null && lost === null);
  const appPort = found?.port ?? record?.port ?? portFrom(io.env);
  // A running copy knows whether its models are loaded, and then a song needs less room.
  const app = appRunning ? await io.runningApp(appPort) : null;
  const input: DoctorInput = {
    appRunning: appRunning || (lost !== null && !lost.silent),
    runningCopy: lost
      ? { ...lostText(lost), note: lost.byHand || lost.silent }
      : isOldBuild(io, app)
        ? outdatedText(appPort)
        : app === "silent"
          ? { detail: "Wavesmith is running, but it is not answering at the moment. It may be busy or still starting.", fix: "wait a moment, then run: wavesmith status", note: true }
          : null,
    shortDisk: app === null || app === "silent" || app.shortDisk === undefined ? io.shortDisk() : app.shortDisk,
    commands,
    diskFreeBytes: io.diskFreeBytes(),
    platform: io.platform,
    demo: demoMode(io),
    engineInstalled: engineInstalled(io),
    installer: installerLine(io),
    weightsPresent: io.weightsPresent(),
    libraryLoads: io.libraryLoads(),
    folderProblem: folderProblem(loadEnv(envFiles(io), io.env)),
    hosted: io.hostedEngine(),
    port3000: io.listenAddresses(3000),
    port8001: io.listenAddresses(8001),
    engineHealthy: await io.engineHealthy(),
    grok: await inspectGrokBuild({
      deep: flags.deep,
      home: io.home,
      env: io.env,
      dataDir: dataDir(io),
    }),
  };
  const checks = doctorChecks(input);
  io.stdout(formatDoctor(checks));
  if (doctorFailed(checks)) {
    io.stdout("Some checks failed. The fix is on the FAIL lines above.\n");
    return 1;
  }
  io.stdout(checks.some((check) => check.note) ? "Nothing failed. Read the NOTE lines above.\n" : "Everything this check looks at is in place.\n");
  return 0;
}

function logs(io: CliIo, follow: boolean): number {
  if (follow) {
    io.followLogs();
    return 0;
  }
  const text = io.logText();
  if (!text) {
    io.stdout("No log yet. Start Wavesmith, then run: wavesmith logs\n");
    return 0;
  }
  const recent = lastLines(text, 200);
  io.stdout(recent.endsWith("\n") || recent.length === 0 ? recent : `${recent}\n`);
  return 0;
}

async function uninstall(io: CliIo, flags: Flags): Promise<number> {
  if (checkoutBlocksUninstall(io.home, io.root)) {
    io.stderr("Refusing to uninstall. The Wavesmith folder is your home folder, or it contains your home.\n");
    return 1;
  }
  if (blockedByFolder(io)) return 1;
  // Removing the state folder would lose the only record of a copy that may still be running.
  if ((await stopNow(io)) !== 0) return 1;
  const plistPath = `${io.home}/Library/LaunchAgents/com.wavesmith.login.plist`;
  const loginItemLeft = io.platform === "darwin" && !endLoginItem(io, plistPath);
  let deleteData = flags.deleteData;
  let deleteWeights = flags.deleteWeights;
  if (!flags.deleteData && !flags.deleteWeights && io.isTty()) {
    const size = (folder: string) => (io.exists(folder) ? sizeText(io.folderBytes(folder)) : "nothing there");
    const songs = io.prompt(`Delete your songs in ${dataDir(io)} (${size(dataDir(io))})? [y/N] `);
    const models = songs === null ? null : io.prompt(`Delete the music engine and its models in ${engineDir(io)} (${size(engineDir(io))})? [y/N] `);
    if (songs === null || models === null) {
      io.stderr("There was no answer, so nothing was removed. Run wavesmith uninstall again.\n");
      return 1;
    }
    deleteData = yes(songs);
    deleteWeights = yes(models);
  } else if (!flags.deleteData && !flags.deleteWeights) {
    io.stdout("There is no terminal to ask in, so your songs and the downloaded models are kept. Pass --delete-data or --delete-weights to remove them.\n");
  }
  const stateDir = io.env.WAVESMITH_STATE_DIR?.trim() || io.stateDir;
  const deleteEnv = deleteClassifyEnv({ root: io.root, stateDir, env: io.env, envText: envFiles(io) });
  const songsFolder = deleteEnv.DATA_DIR ?? `${io.root}/data`;
  const engineFolder = deleteEnv.ENGINE_DIR ?? `${io.root}/engine/ACE-Step-1.5`;
  const toolsFolder = `${io.home}/.local/share/wavesmith`;
  const plan = planUninstall({
    root: io.root,
    home: io.home,
    stateDir,
    deleteData,
    deleteWeights,
    dataDir: songsFolder,
    engineDir: engineFolder,
    ...(io.platform === "darwin" ? {} : { toolsDir: toolsFolder }),
    inspect: {
      realpath: (target) => resolveForDelete(target),
      isSymlink: (target) => fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ?? false,
      list: listFolder,
    },
  });
  let refused = plan.refused.length;
  for (const message of plan.refused) io.stderr(`${message}\n`);
  for (const note of plan.notes) io.stdout(`${note}\n`);
  const gone: string[] = [];
  const planned = [...plan.remove, ...plan.unlink.map((item) => item.link)];
  const emptied = plan.removeEmpty.map((folder) => ({ folder, verdict: classifyDelete(folder, { home: io.home, root: io.root, env: deleteEnv }) }));
  for (const target of planned) {
    const verdict = classifyDelete(target, { home: io.home, root: io.root, env: deleteEnv });
    if (!verdict.ok && !verdict.unlinkOnly) {
      io.stderr(`${verdict.message}\n`);
      refused += 1;
      continue;
    }
    const was = io.exists(target);
    if (was && target === resolveForDelete(songsFolder)) io.stdout(`Deleting your songs in ${target}. This can take a while.\n`);
    if (was && target === resolveForDelete(engineFolder)) io.stdout(`Deleting the music engine and its models in ${target}. This can take a while.\n`);
    io.remove(target);
    if (was && !io.exists(target)) gone.push(target);
  }
  for (const { folder, verdict } of emptied) {
    if (!verdict.ok) {
      io.stderr(`${verdict.message}\n`);
      refused += 1;
    } else if (!io.removeIfEmpty(folder)) {
      io.stdout(`${folder} stays, because there is more in it than Wavesmith's own files: ${listFolder(folder).join(", ") || "it can't be read"}\n`);
    }
  }
  const profiles = [".zprofile", ".bash_profile"];
  if (io.platform !== "darwin") profiles.push(".profile", ".bashrc", ".bash_login", ".zshrc");
  for (const name of profiles) {
    const file = `${io.home}/${name}`;
    const text = io.readText(file);
    if (!text || !text.includes("# Wavesmith")) continue;
    io.writeText(file, stripWavesmithPath(text));
    gone.push(file);
  }
  const places: [words: string, place: string][] = [
    ["The wavesmith command", `${io.home}/.local/bin/wavesmith`],
    ["The menu bar app", `${io.home}/Applications/Wavesmith.app`],
    ["The login item", plistPath],
    ["Its log and its notes on running programs", stateDir],
    ["The Node, pnpm and uv that the installer downloaded", toolsFolder],
    ["Your songs, the library and the keys saved in Settings", songsFolder],
    ["The music engine and its models", engineFolder],
    ...profiles.map((name): [string, string] => ["The two lines for the wavesmith command", `${io.home}/${name}`]),
  ];
  const isIn = (target: string, place: string) =>
    [place, resolveForDelete(place)].some((folder) => target === folder || target.startsWith(`${folder}/`));
  const removed = places
    .filter(([words, place]) => gone.some((target) => isIn(target, place)) && !(loginItemLeft && words === "The login item"))
    // One of these folders can be inside another. Then its own words are enough.
    .filter(([, place]) => gone.some((target) => isIn(target, place) && !places.some(([, other]) => other !== place && other.startsWith(`${place}/`) && isIn(target, other))))
    .map(([words, place]) => `${words}: ${place}`);
  io.stdout("Adding up what stays. This can take a minute.\n");
  io.stdout(
    uninstallReport({
      caches: cacheFolders({ platform: io.platform, home: io.home, root: io.root, env: io.env }),
      platform: io.platform,
      home: io.home,
      root: io.root,
      dataDir: songsFolder,
      engineDir: engineFolder,
      removed,
      exists: (target) => io.exists(target),
      bytes: (target) => io.folderBytes(target),
      mayDelete: (target) => target === io.root || classifyDelete(target, { home: io.home, root: io.root, env: deleteEnv }).ok,
    }),
  );
  if (loginItemLeft) io.stderr(LOGIN_ITEM_LEFT);
  if (refused > 0) {
    io.stderr("Uninstall did not delete those folders.\n");
    return 1;
  }
  return loginItemLeft ? 1 : 0;
}

function listFolder(folder: string): string[] {
  try {
    return fs.readdirSync(folder).sort();
  } catch {
    return [];
  }
}

function yes(answer: string): boolean {
  const value = answer.trim().toLowerCase();
  return value === "y" || value === "yes";
}

const LOGIN_ITEM_LEFT =
  "macOS did not end the login item. Its file is removed, so it is gone after you log out and in again. If you still see Wavesmith in System Settings, under General, Login Items, remove it there.\n";

/** launchctl's answer when it does not know a service. */
const NO_SUCH_SERVICE = 113;

/** False when macOS still has a login item of ours registered. Mostly there is none, and launchctl then fails too. */
function endLoginItem(io: CliIo, plistPath: string): boolean {
  const there = io.exists(plistPath);
  if (io.exec("launchctl", ["bootout", `gui/${io.uid}`, plistPath]).code === 0 || !there) return true;
  return io.exec("launchctl", ["print", `gui/${io.uid}/com.wavesmith.login`]).code === NO_SUCH_SERVICE;
}

function login(io: CliIo, rest: readonly string[]): number {
  const action = rest[0] ?? "status";
  const plistPath = `${io.home}/Library/LaunchAgents/com.wavesmith.login.plist`;
  if (action === "status") {
    io.stdout(io.exists(plistPath) ? "on\n" : "off\n");
    return 0;
  }
  if (action !== "on" && action !== "off") {
    io.stderr("Use: wavesmith login on|off|status\n");
    return 1;
  }
  if (io.platform !== "darwin") {
    io.stderr("Launch at login is only available on macOS.\n");
    return 1;
  }
  if (action === "off") {
    const ended = endLoginItem(io, plistPath);
    io.remove(plistPath);
    if (!ended) {
      io.stderr(LOGIN_ITEM_LEFT);
      return 1;
    }
    io.stdout("Launch at login is off.\n");
    return 0;
  }
  const script = `${io.root}/scripts/wavesmith-login.sh`;
  const plist = renderLaunchAgent(script);
  if (plist.includes("XAI_API_KEY") || plist.includes("EnvironmentVariables")) {
    io.stderr("Refusing to write a login item that contains a secret.\n");
    return 1;
  }
  io.writeText(plistPath, plist);
  io.exec("launchctl", ["bootout", `gui/${io.uid}`, plistPath]);
  const boot = io.exec("launchctl", ["bootstrap", `gui/${io.uid}`, plistPath]);
  if (boot.code !== 0) {
    io.stderr("Couldn't register the login item.\nFix: run wavesmith login on again from Terminal.\n");
    return boot.code || 1;
  }
  io.stdout("Launch at login is on. Wavesmith starts now, and again each time you log in.\n");
  return 0;
}
