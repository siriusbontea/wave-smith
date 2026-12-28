/**
 * cli/update.ts — `wavesmith update`: ask the origin, stop, fetch, install, build, start again.
 *
 * Nothing is stopped or changed before the origin has answered, when there is nothing newer,
 * and while a song is being made. Nothing newer is only up to date when the build is proven to be
 * made from the files that are here (cli/built-from.ts). Else the update is finished. The build that works is set aside first, with the commit it
 * belongs to, so a step that fails leads back to the version from before, also after an update
 * that was cut short. What is said here goes to the log too, and update.json in the state folder
 * says how far it is. That file is for people and the app: nothing here depends on it.
 * The library is not taken back: a migration only adds, and older versions ignore that.
 */
import { builtFrom, headCommit, noteBuild, notePackagesChange } from "./built-from.ts";
import type { Flags } from "./args.ts";
import type { CliIo } from "./io.ts";
import { askOrigin, type OriginAnswer } from "./origin.ts";
import { updateCommands } from "./plans.ts";
import { restartLater } from "./running-copy.ts";
import { setupCommand } from "./setup-command.ts";
import { updateRecordPath, type UpdateRecord, type UpdateStep } from "./update-record.ts";

/** What an update needs from the other commands. Each says itself what is wrong. */
export interface UpdateParts {
  /** Ends the running copy. False when that did not work. Quiet: says only what went wrong. */
  stop(io: CliIo, quiet?: boolean): Promise<boolean>;
  start(io: CliIo, port: number): Promise<boolean>;
  /** The port of the copy that is running, or null. "blocked" when one may be running that can't be ended. */
  findRunning(io: CliIo): Promise<number | null | "blocked">;
  /** The port of a running copy that is older than the build on the disk, or null. */
  olderCopy(io: CliIo): Promise<number | null>;
  libraryProblem(io: CliIo): string;
}

const FAILED: Record<Exclude<UpdateStep, "menu-bar" | "going-back">, string> = {
  download: "The new version could not be downloaded.",
  packages: "The parts of the new version could not be installed.",
  library: "The song library could not be prepared for the new version.",
  build: "The new version could not be built.",
  start: "The new version did not start.",
};

/** In the order of updateCommands(). */
const STEPS = ["download", "packages", "library", "build"] as const;

/**
 * An update that the app starts inherits what Next and pnpm set for the app. With their
 * NODE_ENV=production, pnpm would leave out what the build needs.
 */
export function cleanEnv(env: Record<string, string | undefined>, more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const theirs =
    /^(NODE_ENV|NODE_PATH|HOSTNAME|TURBOPACK|INIT_CWD|PNPM_PACKAGE_NAME|npm_(?!config_).*|npm_config_user_agent|__NEXT.*|NEXT_(?!TELEMETRY_DISABLED$).*|WAVESMITH_(DAEMON|SKIP_ENGINE|ENGINE_PID|NO_OPEN|UPDATE_DETACHED|UPDATE_FROM))$/;
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !theirs.test(name))), ...more } as NodeJS.ProcessEnv;
}

const ask = (io: CliIo) => askOrigin({ git: io.git, root: io.root, home: io.home, hasGitFolder: io.exists(`${io.root}/.git`) });

/** Why a copy with the newest files is not up to date. Null when its build is proven to be made from them. */
function unfinished(io: CliIo): string | null {
  if (io.hasKeptBuild()) return "The last update did not finish.";
  const { status } = builtFrom(io);
  if (status === "current") return null;
  return status === "unknown"
    ? "The newest files are here, but it is not certain that the last update or install finished."
    : "The newest files are here, but Wavesmith was not built from them yet.";
}

function askOrFinish(io: CliIo): OriginAnswer {
  const answer = ask(io);
  const why = answer.status === "current" && !io.updateRunning() ? unfinished(io) : null;
  return why ? { ...answer, status: "newer", message: `${why}\nTo finish it: wavesmith update` } : answer;
}

/** `wavesmith update --check`. Only a question that did not get through is a failure. */
export function checkForUpdate(io: CliIo, flags: Pick<Flags, "json">): number {
  const answer = askOrFinish(io);
  const failed = answer.status === "no-answer";
  if (flags.json) io.stdout(`${JSON.stringify(answer)}\n`);
  else (failed ? io.stderr : io.stdout)(`${answer.message}\n`);
  return failed ? 1 : 0;
}

const RUNS_ALREADY = "Wavesmith is being updated already.\nTo see how far it is: wavesmith logs -f\n";

export async function update(plain: CliIo, flags: Flags, parts: UpdateParts): Promise<number> {
  if (plain.updateRunning()) {
    plain.stderr(RUNS_ALREADY);
    return 1;
  }
  // Started by the app that it is about to stop, it would be stopped with it.
  if (flags.background || plain.startedByApp()) return updateApart(plain, flags, parts);
  if (!plain.beginUpdate()) {
    plain.stderr(RUNS_ALREADY);
    return 1;
  }
  try {
    return await updateLocked(plain, parts);
  } finally {
    plain.endUpdate();
  }
}

/** Decides here what an update decides, because what the other process says is only in the log. */
async function updateApart(plain: CliIo, flags: Flags, parts: UpdateParts): Promise<number> {
  const { io, finish } = recorded(plain);
  const plan = await decide(io, parts);
  if (plan.kind === "refused") {
    finish("failed");
    return 1;
  }
  if (plan.kind === "current" && plan.older === null) {
    io.stdout(`${plan.message}\n`);
    finish("updated", plan.message);
    return 0;
  }
  if (!plain.spawnUpdate(flags.noOpen ? ["--no-open"] : [])) {
    io.stderr("The update could not be started.\nFix: open Terminal and type: wavesmith update\n");
    finish("failed");
    return 1;
  }
  plain.stdout(
    (plan.kind === "current"
      ? "Nothing newer is there. The Wavesmith that is running is older than the one in this folder, and is restarted now.\n"
      : `The update has started.${plan.port === null ? "" : " Wavesmith starts again by itself."}\n`) + "To see how far it is: wavesmith logs -f\n",
  );
  return 0;
}

/** A start may build first, and then waits up to 2 minutes for the page. */
const START_WAIT_SECONDS = 240;

const SONG_FIRST =
  "Wavesmith is making a song right now, so it was not updated. Nothing was changed.\n" +
  "When the song is done, run: wavesmith update\nTo end it now, and lose that song: wavesmith stop, then: wavesmith update\n";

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
    startedAt: new Date().toISOString(), finishedAt: null, from: null, to: null, status: "running", step: null, message: "",
  };
  const save = () => io.replaceText(file, `${JSON.stringify(record)}\n`);
  return {
    io,
    record,
    note(step: UpdateStep) {
      record.step = step;
      save();
    },
    /** Without a message: what was complained about. */
    finish(status: UpdateRecord["status"], message = complaints) {
      Object.assign(record, { status, message: message.trim(), finishedAt: new Date().toISOString() });
      save();
    },
  };
}

type Plan =
  | { kind: "refused" }
  /** `older`: the port of a running copy that has to be restarted. */
  | { kind: "current"; older: number | null; message: string }
  | { kind: "go"; port: number | null; answer: OriginAnswer };

/** What an update would do now. It stops and changes nothing, and a refusal has said why. */
async function decide(io: CliIo, parts: UpdateParts): Promise<Plan> {
  const answer = ask(io);
  if (answer.status === "cannot" || answer.status === "no-answer" || !answer.current) {
    io.stderr(`${answer.message}\n`);
    io.stdout("Nothing was changed.\n");
    return { kind: "refused" };
  }
  if (answer.status === "current" && unfinished(io) === null && io.libraryLoads()) {
    const older = await parts.olderCopy(io);
    if (older === null || !(await io.songInProgress(older))) return { kind: "current", older, message: answer.message };
    io.stderr(restartLater("start"));
    return { kind: "refused" };
  }
  const port = await parts.findRunning(io);
  if (port === "blocked") return { kind: "refused" };
  if (port !== null && (await io.songInProgress(port))) {
    io.stderr(SONG_FIRST);
    return { kind: "refused" };
  }
  return { kind: "go", port, answer };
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

async function updateLocked(plain: CliIo, parts: UpdateParts): Promise<number> {
  const { io, record, note, finish } = recorded(plain);
  // A start that began before holds its lock until the page answers. No new one begins now.
  let free = io.acquireStartLock();
  if (!free) io.stdout("Wavesmith is starting. The update begins when that is done. To leave it, press Control-C.\n");
  for (let i = 0; i < START_WAIT_SECONDS * 2 && !free; i += 1) {
    io.sleep(500);
    free = io.acquireStartLock();
  }
  if (!free) {
    io.stderr("Wavesmith is still starting, so nothing was changed.\nFix: wait a moment, then run: wavesmith update\n");
    finish("failed");
    return 1;
  }
  io.releaseStartLock();
  const plan = await decide(io, parts);
  if (plan.kind === "refused") {
    finish("failed");
    return 1;
  }
  if (plan.kind === "current") {
    if (plan.older !== null && !(await parts.start(io, plan.older))) {
      finish("failed");
      return 1;
    }
    io.stdout(`${plan.message}\n`);
    finish("updated", plan.message);
    return 0;
  }

  const { port, answer } = plan;
  const here = answer.current?.commit ?? "";
  // An update that was cut short left the build of the version it came from. That one is known to work.
  const kept = io.keptCommit();
  const madeFrom = kept ?? builtFrom(io).commit;
  const before = wayBack(io, here, madeFrom);
  record.from = before;
  record.to = answer.latest?.commit ?? null;
  // Until here Control-C ends the command, with nothing changed. From here on it goes back.
  io.holdSignals();
  note("download");
  if (port !== null) {
    io.stdout("Stopping Wavesmith before the update. Your songs, data/, and .env stay where they are.\n");
    if (!(await parts.stop(io))) {
      io.stdout("Nothing was changed.\n");
      finish("failed");
      return 1;
    }
  } else {
    io.stdout("Updating Wavesmith. Your songs, data/, and .env stay where they are.\n");
  }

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

  const goBack = async (step: keyof typeof FAILED): Promise<number> => {
    shielded = true;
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
      const message = `The update did not work, and going back did not work either. Your songs are safe.\nFix: run the installer, which puts Wavesmith in order: ${setupCommand(io.root, io.home)}\n`;
      io.stderr(message);
      finish("failed", message);
      return 1;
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
          `Fix: ${setupCommand(io.root, io.home)}\n`
        : runs
          ? `Wavesmith is as it was before${port === null ? "" : ", and it is running again"}.\nWhat went wrong is in the log: wavesmith logs\n`
          : "The version from before is in place again, but it did not start.\nFix: run wavesmith doctor\n");
    io.stderr(message);
    finish("went-back", message);
    return 1;
  };

  try {
    // Before the first change, so that whatever ends this from here on leaves the way back.
    if (!kept) io.keepBuild(before);
  } catch (error) {
    aside = false;
    io.stderr(`${(error as Error).message}\n`);
    return goBack("download");
  }
  for (const [index, command] of updateCommands().entries()) {
    const step = STEPS[index] ?? "build";
    note(step);
    let done: boolean;
    try {
      done = step === "packages" ? await install() : await runStep(command);
      if (done && step === "download") record.to = headCommit(io);
    } catch (error) {
      io.stderr(`${(error as Error).message}\n`);
      done = false;
    }
    if (!done) return goBack(step);
  }
  noteBuild(io, true);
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
  const message = port === null ? "Wavesmith is updated. To start it: wavesmith start\n" : "Wavesmith is updated, and it is running again.\n";
  io.stdout(`\n${message}`);
  finish("updated", message);
  return 0;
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
