/**
 * cli/update.ts — `wavesmith update`: ask the origin, stop, fetch, install, build, start again.
 *
 * Nothing is stopped or changed before the origin has answered, when there is nothing newer,
 * and while something would be lost: a song, a setup or a model download (cli/busy.ts). Nothing newer
 * is only up to date when the build is proven to be made from the files that are here (cli/built-from.ts).
 * Else the update is finished. The build that works is set aside first, with the commit it belongs to, so a
 * step that fails leads back to the version from before, also after an update that was cut short. What is
 * said here goes to the log too, and update.json in the state folder says how far it is and how it
 * ended, with a name for programs (update-names.ts).
 * The library is not taken back: a migration only adds, and older versions ignore that.
 */
import { builtFrom, headCommit, noteBuild, notePackagesChange, packagesFit, unfinished, UNFINISHED } from "./built-from.ts";
import type { Flags } from "./args.ts";
import { restartLater, underWay, updateLater, type Busy } from "./busy.ts";
import type { CliIo } from "./io.ts";
import { askOrigin, withoutLogins, type OriginAnswer } from "./origin.ts";
import { updateCommands } from "./plans.ts";
import { setupCommand } from "./setup-command.ts";
import type { SetupState } from "./setup-running.ts";
import { FAILED, menuText, type FailedStep, type UpdateName } from "./update-names.ts";
import { readUpdateRecord, updateRecordPath, type UpdateRecord, type UpdateStep } from "./update-record.ts";

/** What an update needs from the other commands. Each says itself what is wrong. */
export interface UpdateParts {
  /** Ends the running copy. False when that did not work. Quiet: says only what went wrong. */
  stop(io: CliIo, quiet?: boolean): Promise<boolean>;
  start(io: CliIo, port: number): Promise<boolean>;
  /** The port of the copy that is running, or null. The name of the reason when one may be running that can't be ended. */
  findRunning(io: CliIo): Promise<number | null | UpdateName>;
  /** The port of a running copy that is older than the build on the disk, or null. */
  olderCopy(io: CliIo): Promise<number | null>;
  libraryProblem(io: CliIo): string;
  setup(io: CliIo): SetupState;
}

/** How an update ended. `runs`: Wavesmith runs now. */
interface Ended {
  status: UpdateRecord["status"];
  name: UpdateName;
  message: string;
  failed?: FailedStep | null;
  runs?: boolean;
}

/** In the order of updateCommands(). */
const STEPS = ["download", "packages", "library", "build"] as const;

/**
 * An update that the app starts inherits what Next and pnpm set for the app. With their
 * NODE_ENV=production, pnpm would leave out what the build needs.
 */
export function cleanEnv(env: Record<string, string | undefined>, more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const theirs =
    /^(NODE_ENV|NODE_PATH|HOSTNAME|TURBOPACK|INIT_CWD|PNPM_PACKAGE_NAME|npm_(?!config_).*|npm_config_user_agent|__NEXT.*|NEXT_(?!TELEMETRY_DISABLED$).*|WAVESMITH_(DAEMON|STARTED_WITH|SKIP_ENGINE|ENGINE_PID|NO_OPEN|UPDATE_DETACHED|UPDATE_FROM))$/;
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !theirs.test(name))), ...more } as NodeJS.ProcessEnv;
}

const ask = (io: CliIo) => askOrigin({ git: io.git, root: io.root, home: io.home, hasGitFolder: io.exists(`${io.root}/.git`) });

function askOrFinish(io: CliIo): OriginAnswer {
  const answer = ask(io);
  const why = answer.status === "current" && !io.updateRunning() ? unfinished(io) : null;
  return why ? { ...answer, status: "unfinished", name: why, message: `${UNFINISHED[why]}\nTo finish it: wavesmith update` } : answer;
}

/** `wavesmith update --check`. Only a question that did not get through is a failure. */
export function checkForUpdate(io: CliIo, flags: Pick<Flags, "json">): number {
  const answer = askOrFinish(io);
  const failed = answer.status === "no-answer";
  const day = answer.name === "newer" && answer.latest?.date;
  const menu = day ? `A newer version is available, from ${day}.` : menuText(answer.name);
  if (flags.json) io.stdout(`${JSON.stringify({ ...answer, menu })}\n`);
  else (failed ? io.stderr : io.stdout)(`${answer.message}\n`);
  return failed ? 1 : 0;
}

const RUNS_ALREADY = "Wavesmith is being updated already.\nTo see how far it is: wavesmith logs -f\n";

/** `--json`: the last line says how it ended, for a program. `status` is "running" when it goes on by itself. */
export async function update(plain: CliIo, flags: Flags, parts: UpdateParts): Promise<number> {
  const ended = await updateOnce(plain, flags, parts);
  if (flags.json) {
    const { status, name, message, failed = null } = ended;
    plain.stdout(`${JSON.stringify({ status, name, failed, message: message.trim(), menu: menuText(name, failed) })}\n`);
  }
  return ended.status === "updated" || ended.status === "running" ? 0 : 1;
}

async function updateOnce(plain: CliIo, flags: Flags, parts: UpdateParts): Promise<Ended> {
  const already = (): Ended => {
    plain.stderr(RUNS_ALREADY);
    return { status: "failed", name: "already-updating", message: RUNS_ALREADY };
  };
  if (plain.updateRunning()) return already();
  // Started by the app that it is about to stop, it would be stopped with it.
  if (flags.background || plain.startedByApp()) return updateApart(plain, flags, parts);
  if (!plain.beginUpdate()) return already();
  try {
    return await updateLocked(plain, parts);
  } finally {
    plain.endUpdate();
  }
}

/** An update was ended in the middle, and what it had set aside is still there. */
export function wasCutShort(io: CliIo): boolean {
  return !io.updateRunning() && io.keptCommit() !== null && readUpdateRecord(io.readText(updateRecordPath(io.stateDir)))?.status === "running";
}

/**
 * For `wavesmith start` after wasCutShort(): finishes that update without asking for a newer version, or puts
 * back the version from before. `port`: where Wavesmith is started then. Null when it is not to be started.
 * Null when another update has begun meanwhile.
 */
export async function finishCutShort(plain: CliIo, parts: UpdateParts, port: number | null): Promise<Ended | null> {
  if (!plain.beginUpdate()) return null;
  try {
    return await updateLocked(plain, parts, { port });
  } finally {
    plain.endUpdate();
  }
}

/** Decides here what an update decides, because what the other process says is only in the log. */
async function updateApart(plain: CliIo, flags: Flags, parts: UpdateParts): Promise<Ended> {
  const { io, finish, said } = recorded(plain);
  const plan = await decide(io, parts);
  if (plan.kind === "refused") return finish("failed", plan.name);
  if (plan.kind === "current" && plan.older === null) {
    io.stdout(`${plan.message}\n`);
    return finish("updated", "up-to-date", plan.message);
  }
  if (!plain.spawnUpdate(flags.noOpen ? ["--no-open"] : [])) {
    io.stderr("The update could not be started.\nFix: open Terminal and type: wavesmith update\n");
    return finish("failed", "not-begun", said());
  }
  const message =
    (plan.kind === "current"
      ? "Nothing newer is there. The Wavesmith that is running is older than the one in this folder, and is restarted now.\n"
      : `The update has started.${plan.port === null ? "" : " Wavesmith starts again by itself."}\n`) + "To see how far it is: wavesmith logs -f\n";
  plain.stdout(message);
  return { status: "running", name: "started", message };
}

/** A start may build first, and then waits up to 2 minutes for the page. */
const START_WAIT_SECONDS = 240;

/**
 * An open page learns from the running app that an update is under way, and asks every 3 seconds.
 * Without this it would only see that Wavesmith is gone, and say how to start it.
 */
const NOTICE_MS = 5000;

/** How much of what a failed step printed is kept for the page. */
const LOG_LINES = 25;

const installerLine = (io: CliIo) => setupCommand(io.root, io.home);

/** A build can take that long. */
const LEFT_STEP_SECONDS = 15 * 60;

/** Two steps at once would spoil each other's files. False when the one that was left is still at work after that time. */
function waitForLeftStep(io: CliIo): boolean {
  if (!io.stepLeft()) return true;
  io.stdout("The last update was ended in the middle, and its last step is still at work. Waiting until that is done.\n");
  for (let i = 0; i < LEFT_STEP_SECONDS * 2 && io.stepLeft(); i += 1) io.sleep(500);
  return !io.stepLeft();
}

/** What is said goes to the log too, and how it went into update.json. */
function recorded(plain: CliIo) {
  let complaints = "";
  const io: CliIo = {
    ...plain,
    stdout: (text) => {
      plain.stdout(text);
      plain.appendLog(text);
    },
    stderr: (text) => {
      plain.stderr(text);
      plain.appendLog(text);
      complaints += text;
    },
  };
  const file = updateRecordPath(io.stateDir);
  const record: UpdateRecord = {
    startedAt: new Date().toISOString(), finishedAt: null, from: null, to: null, status: "running", step: null, name: null, failed: null, message: "", log: [],
  };
  const save = () => io.replaceText(file, `${JSON.stringify(record)}\n`);
  return {
    io,
    record,
    /** From here on a reader finds this update, and never the one before with the lock of this one. */
    begin: save,
    note(step: UpdateStep) {
      record.step = step;
      save();
    },
    said: () => complaints,
    /** Without a message: what was complained about. */
    finish(status: UpdateRecord["status"], name: UpdateName, message = complaints, more: { failed?: FailedStep; runs?: boolean } = {}): Ended {
      const { failed = null, runs = false } = more;
      Object.assign(record, { status, name, failed, message: message.trim(), finishedAt: new Date().toISOString() });
      save();
      return { status, name, message, failed, runs };
    },
  };
}

/**
 * The end of the log, without colours, and without the logins that an address can have. `from`: where this
 * update began in it. What the app wrote before that is about something else.
 */
function lastLines(log: string | null, from: number): string[] {
  const all = log ?? "";
  const text = withoutLogins(all.slice(all.length < from ? 0 : from).slice(-20_000).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""));
  return text.split(/[\r\n]+/).filter((line) => line.trim()).slice(-LOG_LINES).map((line) => line.trimEnd().slice(0, 300));
}

type Plan =
  | { kind: "refused"; name: UpdateName }
  /** `older`: the port of a running copy that has to be restarted. */
  | { kind: "current"; older: number | null; message: string }
  | { kind: "go"; port: number | null; to: string | null };

/** What an update would do now. It stops and changes nothing, and a refusal has said why. */
async function decide(io: CliIo, parts: UpdateParts): Promise<Plan> {
  const answer = ask(io);
  if (answer.status === "cannot" || answer.status === "no-answer" || !answer.current) {
    io.stderr(`${answer.message}\n`);
    io.stdout("Nothing was changed.\n");
    return { kind: "refused", name: answer.name };
  }
  if (answer.status === "current" && unfinished(io) === null && io.libraryLoads()) {
    const older = await parts.olderCopy(io);
    const waits: Busy | null = older === null ? null : await underWay(io, older, parts.setup(io));
    if (waits === null) return { kind: "current", older, message: answer.message };
    io.stderr(restartLater(waits, "start", installerLine(io)));
    return { kind: "refused", name: waits };
  }
  const port = await parts.findRunning(io);
  if (typeof port === "string") return { kind: "refused", name: port };
  const waits = await underWay(io, port, parts.setup(io));
  if (waits) {
    io.stderr(updateLater(waits, installerLine(io)));
    return { kind: "refused", name: waits };
  }
  return { kind: "go", port, to: answer.latest?.commit ?? null };
}

/**
 * Where to go back to: the version that the build was made from. That is another one than the files here
 * when an update was cut short. Commits that nobody else has are never left behind for it.
 */
function wayBack(io: CliIo, here: string, build: string | null): string {
  if (!build || build === here) return here;
  const published = io.git(["rev-list", "--count", "@{upstream}..HEAD"]);
  const onTheWay = io.git(["merge-base", "--is-ancestor", build, here]).code === 0;
  return onTheWay && published.code === 0 && published.stdout.trim() === "0" ? build : here;
}

/** `resume`: finish the one that was cut short, with nothing running. */
async function updateLocked(plain: CliIo, parts: UpdateParts, resume?: { port: number | null }): Promise<Ended> {
  const { io, record, begin, note, finish } = recorded(plain);
  begin();
  if (!waitForLeftStep(io)) {
    io.stderr("The last step of the update before is still at work, so nothing was changed.\nFix: wait a few minutes, then run: wavesmith update\n");
    return finish("failed", "step-still-running");
  }
  // A start that began before holds its lock until the page answers. No new one begins now.
  let free = io.acquireStartLock();
  if (!free) io.stdout("Wavesmith is starting. The update begins when that is done. To leave it, press Control-C.\n");
  for (let i = 0; i < START_WAIT_SECONDS * 2 && !free; i += 1) {
    io.sleep(500);
    free = io.acquireStartLock();
  }
  if (!free) {
    io.stderr("Wavesmith is still starting, so nothing was changed.\nFix: wait a moment, then run: wavesmith update\n");
    return finish("failed", "still-starting");
  }
  io.releaseStartLock();
  const plan: Plan = resume ? { kind: "go", port: resume.port, to: headCommit(io) } : await decide(io, parts);
  if (plan.kind === "refused") return finish("failed", plan.name);
  if (plan.kind === "current") {
    if (plan.older !== null && !(await parts.start(io, plan.older))) return finish("failed", "not-restarted");
    io.stdout(`${plan.message}\n`);
    return finish("updated", plan.older === null ? "up-to-date" : "restarted", plan.message, { runs: plan.older !== null });
  }

  const { port, to } = plan;
  if (port !== null && !resume) {
    io.sleep(Math.max(0, Date.parse(record.startedAt) + NOTICE_MS - Date.now()));
    // A song can have been started meanwhile.
    const waits = await underWay(io, port, parts.setup(io));
    if (waits) {
      io.stderr(updateLater(waits, installerLine(io)));
      return finish("failed", waits);
    }
  }
  const here = headCommit(io) ?? "";
  // An update that was cut short left the build of the version it came from. That one is known to work.
  const kept = io.keptCommit();
  const madeFrom = kept ?? builtFrom(io).commit;
  const before = wayBack(io, here, madeFrom);
  record.from = before;
  record.to = to;
  // Until here Control-C ends the command, with nothing changed. From here on it goes back.
  io.holdSignals();
  note(resume ? "packages" : "download");
  if (resume) {
    io.stdout("The last update was ended in the middle. It is finished first, which can take a few minutes. Your songs, data/, and .env stay where they are.\n");
  } else if (port !== null) {
    io.stdout("Stopping Wavesmith before the update. Your songs, data/, and .env stay where they are.\n");
    if (!(await parts.stop(io))) {
      io.stdout("Nothing was changed.\n");
      return finish("failed", "not-stopped");
    }
  } else {
    io.stdout("Updating Wavesmith. Your songs, data/, and .env stay where they are.\n");
  }

  // Nothing of this copy runs any more, so what comes from here on is of this update.
  const logFrom = io.logText()?.length ?? 0;
  let installed = false;
  // While it goes back, a second Control-C must not end the step that puts things in order.
  let shielded = false;
  const runStep = async (command: readonly string[]) => {
    const [program = "", ...args] = command;
    io.stdout(`\n$ ${command.join(" ")}\n`);
    return (await io.step(program, args, { shielded })).code === 0;
  };
  // False when the build is still in its place, because it could not be moved.
  let aside = true;
  const install = async (more: string[] = []) => {
    installed = true;
    if (!(await runStep([...(updateCommands()[1] ?? []), ...more]))) return false;
    if (io.libraryLoads()) return true;
    // pnpm keeps what it built for the Node that was there before.
    await runStep(["pnpm", "rebuild", "better-sqlite3"]);
    if (io.libraryLoads()) return true;
    io.stderr(parts.libraryProblem(io));
    return false;
  };

  const goBack = async (step: FailedStep): Promise<Ended> => {
    shielded = true;
    // Now, because what going back prints comes after it.
    record.log = lastLines(io.logText(), logFrom);
    note("going-back");
    io.stdout(`\n${FAILED[step]} Going back to the version from before.\n`);
    const tryTo = async (what: () => Promise<boolean>) => {
      try {
        return await what();
      } catch (error) {
        io.stderr(`${(error as Error).message}\n`);
        return false;
      }
    };
    const ready = await tryTo(async () => {
      if (step === "start" && !(await parts.stop(io, true))) return false;
      // --keep stops when it would write over a file that the person changed.
      if (headCommit(io) !== before && !(await runStep(["git", "reset", "--keep", before]))) return false;
      if (aside) io.putBuildBack();
      return true;
    });
    if (!ready) {
      const message = `The update did not work, and going back did not work either. Your songs are safe.\nFix: run the installer, which puts Wavesmith in order: ${installerLine(io)}\n`;
      io.stderr(message);
      return finish("failed", "going-back-failed", message, { failed: step });
    }
    const moved = installed || here !== before;
    const complete = !moved || (await tryTo(() => install(["--prefer-offline"])));
    if (moved && !complete) notePackagesChange(io);
    else if (moved && madeFrom === before) noteBuild(io, true);
    const runs = port === null || (await tryTo(() => parts.start(io, port)));
    const message =
      `The update did not work. ${FAILED[step]} ` +
      (!complete
        ? `The version from before is in place again${port !== null && runs ? ", and it is running" : ""}, but its packages could not all be put back.\n` +
          `Fix: ${installerLine(io)}\n`
        : runs
          ? `Wavesmith is as it was before${port === null ? "" : ", and it is running again"}.\nWhat went wrong is in the log: wavesmith logs\n`
          : "The version from before is in place again, but it did not start.\nFix: run wavesmith doctor\n");
    io.stderr(message);
    const name = !complete ? "went-back-parts-missing" : !runs ? "went-back-not-started" : port === null ? "went-back" : "went-back-running";
    return finish("went-back", name, message, { failed: step, runs: port !== null && runs });
  };

  if (resume && kept === here) {
    // It had not begun to change the files, or had put them back already.
    const complete = packagesFit(io) || (await install(["--prefer-offline"]));
    io.putBuildBack();
    if (!complete) notePackagesChange(io);
    const runs = port === null || (await parts.start(io, port));
    const message = !complete
      ? `The version from before is in place again, but its packages could not all be put back.\nFix: ${installerLine(io)}\n`
      : runs
        ? `The last update was ended in the middle. Wavesmith is as it was before${port === null ? "" : ", and it is running again"}.\nTo update it: wavesmith update\n`
        : "The version from before is in place again, but it did not start.\nFix: run wavesmith doctor\n";
    (complete && runs ? io.stdout : io.stderr)(message);
    const name = !complete ? "went-back-parts-missing" : !runs ? "went-back-not-started" : port === null ? "put-back" : "put-back-running";
    return finish("went-back", name, message, { runs: port !== null && runs });
  }

  try {
    // Before the first change, so that whatever ends this from here on leaves the way back.
    if (!kept) io.keepBuild(before);
  } catch (error) {
    aside = false;
    io.stderr(`${(error as Error).message}\n`);
    return goBack("download");
  }
  // One that was ended after its build only has to be started.
  const ready = resume !== undefined && builtFrom(io).status === "current";
  for (const [index, command] of updateCommands().entries()) {
    const step = STEPS[index] ?? "build";
    if (ready || (resume && step === "download")) continue;
    note(step);
    let done: boolean;
    try {
      done = step === "packages" ? await install(resume ? ["--prefer-offline"] : []) : await runStep(command);
      if (done && step === "download") record.to = headCommit(io);
    } catch (error) {
      io.stderr(`${(error as Error).message}\n`);
      done = false;
    }
    if (!done) return goBack(step);
  }
  if (!ready) noteBuild(io, true);
  if (port !== null) {
    note("start");
    io.stdout("\nStarting Wavesmith again.\n");
    if (!(await parts.start(io, port))) return goBack("start");
  }
  io.dropKeptBuild();
  if (io.platform === "darwin") {
    note("menu-bar");
    await refreshMenuBar(io);
  }
  const message = port === null ? "Wavesmith is updated.\nTo start it: wavesmith start\n" : "Wavesmith is updated, and it is running again.\n";
  io.stdout(`\n${message}`);
  return finish("updated", port === null ? "updated" : "updated-running", message, { runs: port !== null });
}

const REOPEN = "The one that is open is still the old one. In the menu bar, choose Quit, then open Wavesmith again.\n";

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * Builds the menu bar app again where there is one, and opens it again if it was open. False when it was
 * not built. The installer does it here too (cli/main.ts), and then also where there is none yet.
 */
export async function refreshMenuBar(io: CliIo, { create = false } = {}): Promise<boolean> {
  const app = io.env.WAVESMITH_APP_DEST || `${io.home}/Applications/Wavesmith.app`;
  for (const other of io.otherMenuBarApps(app)) {
    const why = create || io.exists(app) ? `because Wavesmith keeps its own in ${app}` : `because Wavesmith only builds the one in ${app}, and there is none`;
    io.stdout(`\nThe menu bar app in ${other} was not built again, ${why}. To build that one: WAVESMITH_APP_DEST=${quoted(other)} ${quoted(`${io.root}/scripts/build-mac-app.sh`)}\n`);
  }
  if (!create && !io.exists(app)) return true;
  if (!io.command("swiftc").ok) {
    io.stdout(`\nThe menu bar app ${io.exists(app) ? "stays as it is" : "was not built"}, because Apple's developer tools are missing. To get them: xcode-select --install\n`);
    return false;
  }
  // Before the build: afterwards the file at that place is another one than the program that is open.
  const open = io.programsAt(`${app}/Contents/MacOS/Wavesmith`);
  if (!create) io.stdout("\nBuilding the menu bar app again.\n");
  if ((await io.step("bash", [`${io.root}/scripts/build-mac-app.sh`])).code !== 0) {
    io.stdout("The menu bar app could not be built. If there was one, it stays as it was.\n");
    return false;
  }
  if (open.length === 0) return true;
  // It waits for the answer of this command, so it can't be closed from here.
  if (open.some(({ pid }) => io.ancestors().includes(pid))) {
    io.stdout(`The menu bar app is updated. ${REOPEN}`);
    return true;
  }
  const still = ({ pid, startedAt }: { pid: number; startedAt: string }) => io.processIdentity(pid)?.startedAt === startedAt;
  for (const program of open) if (still(program)) io.signalOnly(program.pid, "SIGTERM");
  for (let i = 0; i < 25 && open.some(still); i += 1) io.sleep(200);
  if (open.some(still)) {
    io.stdout(`The menu bar app is updated. ${REOPEN}`);
    return true;
  }
  io.openApp(app);
  io.stdout("The menu bar app was opened again.\n");
  return true;
}
