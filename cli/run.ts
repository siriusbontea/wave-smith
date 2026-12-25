/**
 * cli/run.ts — wavesmith commands.
 * Start refuses a second copy. Update and uninstall leave songs in place
 * unless uninstall is told to delete them.
 */

import fs from "node:fs";
import { parseArgs, type Flags } from "./args.ts";
import { doctorChecks, doctorFailed, formatDoctor, type DoctorInput } from "./doctor.ts";
import { engineIsInstalled } from "./engine-installed.ts";
import { folderProblem, loadEnv, readEnvFiles } from "./envfile.ts";
import { inspectGrokBuild } from "./grok-build.ts";
import { APP_MARKER, ENGINE_MARKER, SUPERVISOR_MARKER, isOurProcess, isUnprovenLinuxStart, isUnprovenLocalStart } from "./identity.ts";
import type { CliIo } from "./io.ts";
import { renderLaunchAgent } from "./launchd.ts";
import { decideStart, parsePid, portFrom, serializePid, type PidRecord } from "./pid.ts";
import { lastLines, planUninstall, resolveConfiguredDir, stripWavesmithPath, updateCommands } from "./plans.ts";
import { isOutdated, lostText, outdatedText, type LostCopy } from "./running-copy.ts";
import { setupCommand } from "./setup-command.ts";
import { setupIsRunning } from "./setup-running.ts";
import { cacheFolders, sizeText, uninstallReport } from "./uninstall-report.ts";
import { checkoutBlocksUninstall, classifyDelete, deleteClassifyEnv, resolveForDelete } from "./uninstall-guard.ts";

export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    io.stdout(parsed.message.endsWith("\n") ? parsed.message : `${parsed.message}\n`);
    return parsed.exitCode;
  }
  switch (parsed.command) {
    case "start":
      return start(io, parsed.flags);
    case "stop":
      return stop(io);
    case "status":
      return status(io);
    case "open":
      return open(io);
    case "update":
      return update(io);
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
      `Fix: if you know that it is Wavesmith, end it: kill ${pids.join(" ")}\n` +
      "Or restart this computer. Then run: wavesmith start\n"
    );
  }
  return (
    "Wavesmith may still be running.\n" +
    "It was started by an older version, and this computer's time zone has changed since. " +
    `Wavesmith can't be sure process ${pids.join(", ")} is its own, so nothing was stopped or removed.\n` +
    "Fix: change the time zone back to what it was, then run: wavesmith stop\n" +
    "If you can't, restart this computer, then run: wavesmith start\n"
  );
}

/** True when the command has to end here, because an older copy may still be running. */
function blockedByUnproven(io: CliIo): boolean {
  const unproven = unprovenPids(io, parsePid(io.readText(pidPath(io))));
  if (unproven.pids.length === 0) return false;
  io.stderr(unprovenMessage(unproven));
  return true;
}

function setupRunning(io: CliIo): boolean {
  const file = `${dataDir(io)}/setup-progress.json`;
  return setupIsRunning(io.readText(file), io.modifiedAt(file));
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

/** The same line as in the app. It needs a stopped Wavesmith. */
function installerLine(io: CliIo): string {
  return `wavesmith stop, then: ${setupCommand(io.root, io.home)}`;
}

/** Something of Wavesmith is left that wavesmith stop can end. Null when nothing is. */
function leftToStop(io: CliIo, record: PidRecord | null, port: number): string | null {
  if (ownedProcesses(io, record).length > 0) {
    return "Part of an earlier Wavesmith is still running.\nFix: wavesmith stop, then: wavesmith start\n";
  }
  if (io.listenAddresses(port).length === 0) return null;
  const page = io.setupPage();
  if (page === "none") return null;
  // The script behind setupPage has said what to do.
  if (page === "unproven") return "";
  const running = setupRunning(io);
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

/** A Wavesmith on the port that nothing on record leads to, or a program there that does not answer. */
async function lostCopy(io: CliIo, record: PidRecord | null): Promise<LostCopy | null> {
  if (ownedProcesses(io, record).length > 0) return null;
  const port = record?.port ?? portFrom(io.env);
  const addresses = io.listenAddresses(port);
  if (addresses.length === 0) return null;
  const listeners = io.loopbackListeners(port);
  const ours = listeners?.filter((listener) => listener.ours) ?? [];
  if (ours.length > 0) {
    // The process proves it, so there is no answer to wait for.
    const byHand = !ours.some((listener) => listener.byCommand);
    return { port, pids: ours.map((listener) => listener.pid), elsewhere: false, byHand, silent: false };
  }
  const app = await io.runningApp(port);
  const other = listeners?.every((listener) => listener.elsewhere) ?? false;
  if (app === "silent") {
    // Wavesmith listens on 127.0.0.1 only.
    return addresses.includes("127.0.0.1") ? { port, pids: [], elsewhere: other, byHand: false, silent: true } : null;
  }
  if (!app) return null;
  const elsewhere = other || (app.setupCommand !== null && !isOwnSetupLine(io, app.setupCommand));
  return { port, pids: [], elsewhere, byHand: false, silent: false };
}

const asMessage = ({ detail, fix }: { detail: string; fix: string }, then = "") => `${detail}\nFix: ${fix}\n${then}`;

async function start(io: CliIo, flags: Flags): Promise<number> {
  if (!io.acquireStartLock()) {
    io.stderr("Wavesmith is already starting.\nFix: wait a moment, then run wavesmith status\n");
    return 1;
  }
  try {
    if (blockedByUnproven(io)) return 1;
    const port = portFrom(io.env);
    const record = parsePid(io.readText(pidPath(io)));
    const ours = supervisorMatches(io, record);
    if (!ours) {
      // Before the pid file goes: wavesmith stop needs it to find what is left.
      const left = leftToStop(io, record, port);
      if (left !== null) {
        io.stderr(left);
        return 1;
      }
    }
    if (record && !ours) io.remove(pidPath(io));
    const decision = decideStart({
      record: ours ? record : null,
      supervisorAlive: ours,
      listeners: io.listenAddresses(port),
      port,
    });
    if (decision.action === "already") {
      if (await runsOldBuild(io, decision.port)) {
        io.stderr(asMessage(outdatedText(decision.port)));
        return 1;
      }
      io.stdout(`Wavesmith is already running at ${appUrl(decision.port)}\n`);
      if (!flags.noOpen) io.openUrl(appUrl(decision.port));
      return 0;
    }
    if (decision.action === "refuse") {
      const lost = await lostCopy(io, { ...NO_RECORD, port });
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
    const setupIsRunning = setupRunning(io);
    // Not a reason to refuse: a hosted engine can only be chosen inside the app.
    if (!mock && !engineReady && !setupIsRunning && !io.hostedEngine()) {
      io.stderr(
        "The music engine is not installed yet, so songs can't be made on this computer.\n" +
          `Fix: ${installerLine(io)}\nOr choose a hosted music engine in Settings.\n`,
      );
    }
    if (!io.buildPresent() && io.env.WAVESMITH_SKIP_BUILD !== "1") {
      io.stdout("Building Wavesmith. This takes a minute.\n");
      const built = io.exec("pnpm", ["build"]);
      if (built.code !== 0) {
        io.stderr("The build failed.\nFix: run wavesmith doctor\n");
        return built.code || 1;
      }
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
    const ready = await io.waitUntilAnswering(port, 120_000);
    if (!ready) {
      io.stderr("Wavesmith is still starting.\nFix: run wavesmith logs\n");
      return 1;
    }
    io.stdout(`Wavesmith is ready at ${appUrl(port)}\n`);
    return 0;
  } finally {
    io.releaseStartLock();
  }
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

async function stop(io: CliIo): Promise<number> {
  const pageGone = closeSetupPage(io);
  const code = await stopCopy(io);
  return pageGone ? code : 1;
}

async function stopCopy(io: CliIo): Promise<number> {
  const record = parsePid(io.readText(pidPath(io)));
  const targets = ownedProcesses(io, record);
  if (targets.length === 0) {
    if (blockedByUnproven(io)) return 1;
    const lost = await lostCopy(io, record);
    io.remove(pidPath(io));
    if (lost && !lost.elsewhere) {
      io.stderr(asMessage(lostText(lost)));
      return 1;
    }
    io.stdout(lost?.silent ? `No Wavesmith from this folder is running.\n${lostText(lost).detail}\n` : "Wavesmith is not running.\n");
    return 0;
  }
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
  io.remove(pidPath(io));
  io.stdout("Wavesmith stopped.\n");
  return 0;
}

async function status(io: CliIo): Promise<number> {
  const port = portFrom(io.env);
  const record = parsePid(io.readText(pidPath(io)));
  const running = supervisorMatches(io, record);
  if (!running) {
    const unproven = unprovenPids(io, record);
    if (unproven.pids.length > 0) {
      io.stdout(unprovenMessage(unproven));
      return 0;
    }
    const lost = await lostCopy(io, record);
    if (lost) {
      io.stdout(asMessage(lostText(lost)));
      return 0;
    }
    io.stdout("Wavesmith is not running.\nStart it with: wavesmith start\n");
    return 0;
  }
  const listen = io.listenAddresses(record?.port ?? port);
  const app = listen.length > 0 ? await io.runningApp(record?.port ?? port) : null;
  const old = isOldBuild(io, app);
  // The menu bar app shows the first line only. The installer looks for "Wavesmith is running." in it.
  io.stdout(`${old ? "An older Wavesmith is running." : "Wavesmith is running."}${app === "silent" ? " It is not answering at the moment." : ""}\n`);
  io.stdout(`App    ${appUrl(record?.port ?? port)}\n`);
  io.stdout(
    listen.length === 0
      ? "The app port is not open yet.\n"
      : `Listening on ${listen.join(", ")}.\n`,
  );
  if (old) io.stdout(asMessage(outdatedText(record?.port ?? port)));
  return 0;
}

async function open(io: CliIo): Promise<number> {
  const record = parsePid(io.readText(pidPath(io)));
  const port = record?.port ?? portFrom(io.env);
  if (!supervisorMatches(io, record)) {
    if (blockedByUnproven(io)) return 1;
    const lost = await lostCopy(io, record);
    io.stderr(lost ? asMessage(lostText(lost)) : "Wavesmith is not running.\nFix: wavesmith start\n");
    return 1;
  }
  if (await runsOldBuild(io, port)) {
    io.stderr(asMessage(outdatedText(port)));
    return 1;
  }
  io.openUrl(appUrl(port));
  io.stdout(`Opening ${appUrl(port)}\n`);
  return 0;
}

async function update(io: CliIo): Promise<number> {
  if (blockedByUnproven(io)) return 1;
  const record = parsePid(io.readText(pidPath(io)));
  const lost = await lostCopy(io, record);
  if (lost && !lost.elsewhere) {
    // Its page would lose the files it is made of.
    io.stderr(asMessage(lostText(lost), lost.silent ? "" : "Then run: wavesmith update\n"));
    return 1;
  }
  const wasRunning = ownedProcesses(io, record).length > 0;
  if (wasRunning) {
    io.stdout("Stopping Wavesmith before the update. Your songs, data/, and .env stay where they are.\n");
    if ((await stop(io)) !== 0) return 1;
  } else {
    io.stdout("Updating Wavesmith. Your songs, data/, and .env stay where they are.\n");
  }
  for (const [command, ...args] of updateCommands()) {
    if (!command) continue;
    io.stdout(`\n$ ${[command, ...args].join(" ")}\n`);
    const result = io.exec(command, args);
    if (result.code === 0 && command === "pnpm" && args[0] === "install" && !io.libraryLoads()) {
      // pnpm keeps what it built for the Node that was there before.
      io.stdout("\n$ pnpm rebuild better-sqlite3\n");
      io.exec("pnpm", ["rebuild", "better-sqlite3"]);
      if (!io.libraryLoads()) {
        io.stderr(libraryProblem(io));
        return 1;
      }
    }
    if (result.code !== 0) {
      io.stderr(
        command === "git" && !io.exists(`${io.root}/.git`)
          ? "This copy has no .git folder, so it can't update itself. It still works as it is.\n" +
              "Fix: install Wavesmith again as in the README, into a new folder, and move data/ and .env there.\n"
          : `That step failed (${command}).\nFix: run wavesmith doctor\n`,
      );
      return result.code || 1;
    }
  }
  if (wasRunning) {
    io.stdout("\nStarting Wavesmith again.\n");
    return start(io, {
      noOpen: false,
      foreground: false,
      follow: false,
      deleteData: false,
      deleteWeights: false,
      deep: false,
    });
  }
  io.stdout("\nUpdate finished. Start again with: wavesmith start\n");
  return 0;
}

async function doctor(io: CliIo, flags: Flags): Promise<number> {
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
  const lost = await lostCopy(io, record);
  const appRunning = supervisorMatches(io, record);
  const appPort = record?.port ?? portFrom(io.env);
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
  if ((await stop(io)) !== 0) return 1;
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
