/**
 * lib/setup/downloads.ts — the model downloads a person can start in Settings.
 *
 *   planning  the engine's own downloader, run as a child process. It has no
 *             progress to ask for, so progress is the bytes on disk.
 *   writer    Ollama's pull (lib/setup/ollama.ts), which reports progress.
 *
 * One download at a time, of either kind. The state is in memory and the page
 * polls it. A download never outlives the app: closing Wavesmith ends it, and a
 * lock file in the engine's checkpoints folder finds a child that survived a
 * crash, and keeps a second copy of Wavesmith from downloading into the same
 * folder. Only a whole model counts as downloaded (lib/setup/model-files.ts).
 */
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { engineInstalled, enginePath } from "@/lib/engine/paths";
import { env } from "@/lib/env";
import { endWithApp, signalGroup } from "./end-with-app";
import { folderBytes, freeBytes, modelFolder, modelReady } from "./model-files";
import { pullWriterModel } from "./ollama";
import { findProgram, helperEnv, readProgram } from "./programs";
import {
  type DownloadView,
  formatGb,
  howToGetStandard,
  howToRepairStandard,
  isPlanningModel,
  PLANNING_MODELS,
  planningLabel,
  type PlanningModelName,
  WRITER_MODELS,
} from "./recommend";
import { setupCommand } from "./setup-command";
import { readSetupStatus } from "./status";

/** Kept free on top of the download, so the computer stays usable. Our own margin. */
const SPARE_BYTES = 2e9;
/** Below this a running download is stopped. */
const LOW_DISK_BYTES = 5e8;
const STALLED_MS = 15 * 60_000;
const KILL_AFTER_MS = 5000;

const SETUP_RUNS = "Setup is still running and downloading its own files. Try again after setup has finished.";
const SETUP_BEGAN = "Setup was started, so this download was stopped. Start it again after setup has finished.";
const INTERRUPTED = "Wavesmith was closed before this download was finished. Download again to finish it.";

const REMOVING = "Unfinished files are being removed. Try again in a moment.";

interface Run {
  view: DownloadView;
  /** The first reason to stop wins. What has arrived is always kept. */
  stopped: "cancelled" | { because: string } | null;
  /** Ends whatever is running now. Set once there is something to end. */
  end: (() => void) | null;
  finished: Promise<void>;
}

interface Slot {
  run: Run | null;
  last: DownloadView | null;
  /** Unfinished files are being removed. */
  removing: boolean;
  childPid: number | null;
}

const globalForDownloads = globalThis as unknown as { __wavesmithDownloads?: Slot };
function slot(): Slot {
  return (globalForDownloads.__wavesmithDownloads ??= { run: null, last: null, removing: false, childPid: null });
}

/** The running download, else how the last one ended. */
export function downloadView(): DownloadView | null {
  const { run, last } = slot();
  return run?.view ?? last;
}

/** Starts a download and returns at once. A string is the reason it was not started. */
export async function startDownload(
  wanted: { kind: "planning"; model: PlanningModelName; refusal: () => Promise<string | null> } | { kind: "writer"; model: string },
): Promise<string | null> {
  const all = slot();
  if (all.run) {
    const same = all.run.view.kind === wanted.kind && all.run.view.model === wanted.model && !all.run.stopped;
    return same ? null : "Another download is running. Wait for it to finish, or cancel it first.";
  }
  if (all.removing) return REMOVING;
  if (readSetupStatus(env.dataDir).running) return SETUP_RUNS;
  const listed =
    wanted.kind === "planning"
      ? PLANNING_MODELS.find((m) => m.name === wanted.model)
      : WRITER_MODELS.find((m) => m.tag === wanted.model);
  if (!listed) return "Wavesmith does not know this model.";

  // Taken before the first await, so a second click finds it.
  let finish = () => {};
  const run: Run = {
    view: {
      kind: wanted.kind,
      model: wanted.model,
      label: listed.label,
      state: "running",
      completedBytes: 0,
      totalBytes: listed.downloadBytes,
      message: null,
    },
    stopped: null,
    end: null,
    finished: new Promise((resolve) => (finish = resolve)),
  };
  const before = all.last;
  all.run = run;
  all.last = null;
  const settle = (last: DownloadView | null) => {
    all.last = last;
    all.run = null;
    finish();
  };

  try {
    const refusal = wanted.kind === "planning" ? await preparePlanning(wanted.model, wanted.refusal) : prepareWriter(listed);
    if (refusal) {
      settle(before);
      return refusal;
    }
  } catch (err) {
    console.error("[downloads] could not prepare:", err);
    settle(before);
    return "Wavesmith could not prepare the download. Is the disk writable?";
  }

  const work = wanted.kind === "planning" ? runPlanning(run, wanted.model) : runWriter(run);
  void work
    .catch((err: unknown) => {
      console.error("[downloads] download failed:", err);
      return { state: "failed" as const, message: "The download stopped because of an unexpected error. Try again." };
    })
    .then((end) => settle({ ...run.view, ...end }));
  return null;
}

/** Ends the running download and waits until nothing of it is left running. */
export async function cancelDownload(): Promise<boolean> {
  const run = slot().run;
  if (!run) return false;
  stop(run, "cancelled");
  await run.finished;
  return true;
}

function stop(run: Run, reason: NonNullable<Run["stopped"]>): void {
  if (run.stopped) return;
  run.stopped = reason;
  run.end?.();
}

/** Removes what a stopped download left. A whole model is never removed. */
export async function removeUnfinished(model: PlanningModelName): Promise<string | null> {
  const all = slot();
  if (all.run) return "A download is running. Cancel it first.";
  if (all.removing) return REMOVING;
  if (readSetupStatus(env.dataDir).running) return SETUP_RUNS;
  if (modelReady(model)) return "This model is whole, so nothing was removed.";
  if (!isSeparate(model)) return howToRepairStandard(setupCommand());
  all.removing = true;
  try {
    if (!(await takeLock(model))) return OTHER_COPY;
    const removed = await removeFolder(model);
    releaseLock();
    if (!removed) return "Some files could not be removed.";
    all.last = null;
    return null;
  } finally {
    all.removing = false;
  }
}

// ── Planning model ──────────────────────────────────────────────────────────

const OTHER_COPY = "Another copy of Wavesmith is downloading a model for this music engine. Wait until it has finished.";

function isSeparate(model: PlanningModelName): boolean {
  return PLANNING_MODELS.some((m) => m.name === model && m.separate);
}

async function preparePlanning(model: PlanningModelName, refusal: () => Promise<string | null>): Promise<string | null> {
  if (!engineInstalled()) return "The music engine is not installed yet. Run the installer first.";
  if (modelReady(model)) return `${planningLabel(model)} is already on this computer.`;
  if (!isSeparate(model)) {
    return folderBytes(modelFolder(model)) > 0
      ? howToRepairStandard(setupCommand())
      : `${planningLabel(model)} comes with setup. ${howToGetStandard(setupCommand())}`;
  }
  if (!findProgram("uv")) return "The program uv, which runs the music engine's downloader, was not found. Run the installer again.";
  const refused = await refusal();
  if (refused) return refused;
  const folder = modelFolder(model);
  // Files that are already whole are kept. The downloader's unfinished pieces, in .cache, may not be.
  const kept = folderBytes(folder) - folderBytes(path.join(/*turbopackIgnore: true*/ folder, ".cache"));
  const total = PLANNING_MODELS.find((m) => m.name === model)!.downloadBytes;
  const full = tooFull(total - kept, freeBytes(folder), "on the disk that holds the music engine");
  if (full) return full;
  return (await takeLock(model)) ? null : OTHER_COPY;
}

export function tooFull(download: number, free: number | null, where: string): string | null {
  const need = Math.max(0, download) + SPARE_BYTES;
  if (free === null || free >= need) return null;
  return `Not enough room: this needs ${formatGb(need)} free (the download, and ${formatGb(SPARE_BYTES)} to spare), and there is ${formatGb(free)} free ${where}.`;
}

type End = Pick<DownloadView, "state" | "message">;

async function runPlanning(run: Run, model: PlanningModelName): Promise<End> {
  const folder = modelFolder(model);
  let ticks: NodeJS.Timeout | undefined;
  let outcome: ChildOutcome = { code: null, diskFull: false };
  try {
    if (!run.stopped) {
      let grewAt = Date.now();
      ticks = setInterval(() => {
        const bytes = folderBytes(folder);
        if (bytes !== run.view.completedBytes) grewAt = Date.now();
        run.view.completedBytes = bytes;
        const free = freeBytes(folder);
        if (free !== null && free < LOW_DISK_BYTES) stop(run, { because: "The disk is almost full, so the download was stopped." });
        else if (readSetupStatus(env.dataDir).running) stop(run, { because: SETUP_BEGAN });
        else if (Date.now() - grewAt > STALLED_MS) {
          stop(run, { because: "Nothing arrived for 15 minutes, so the download was stopped. Check the internet connection and try again." });
        }
      }, 1000);
      outcome = await runDownloader(run, model);
    }
  } finally {
    clearInterval(ticks);
    releaseLock();
  }
  run.view.completedBytes = folderBytes(folder);
  if (modelReady(model)) return { state: "done", message: null };
  if (run.stopped === "cancelled") {
    return { state: "cancelled", message: "Cancelled. What has arrived is still on the disk." };
  }
  if (run.stopped) return { state: "failed", message: run.stopped.because };
  return { state: "failed", message: explainDownloader(outcome) };
}

interface ChildOutcome {
  code: number | null;
  diskFull: boolean;
}

function explainDownloader({ code, diskFull }: ChildOutcome): string {
  if (diskFull) return "The disk is full. Make room, then download again.";
  if (code === null) return "The music engine's downloader could not be started, or was stopped from outside. Try again.";
  if (code === 0) return "The download ended, but some files are missing or cut short. Download again to finish it.";
  return "The music engine's downloader stopped with an error. Check the internet connection, then try again. The Wavesmith log has the details.";
}

/** Runs until every process of the downloader is gone. */
function runDownloader(run: Run, model: PlanningModelName): Promise<ChildOutcome> {
  return new Promise((resolve) => {
    const uv = findProgram("uv");
    if (!uv) return resolve({ code: null, diskFull: false });
    // The engine folder is an argument, not the working directory, so the
    // bundler does not search it. --force: see docs/ENGINE_NOTES.md §2a.
    const args = [
      "run", "--no-sync", "--directory", enginePath(),
      "acestep-download", "--model", model, "--skip-main", "--force", "--dir", enginePath("checkpoints"),
    ];
    const child: ChildProcess = spawn(uv, args, {
      // Its own process group: uv starts Python, and both have to end together.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: helperEnv({
        HF_HUB_DISABLE_TELEMETRY: "1",
        HF_HUB_DISABLE_IMPLICIT_TOKEN: "1",
        // No second copy of the data in the home folder.
        HF_XET_CHUNK_CACHE_SIZE_BYTES: "0",
        PYTHONUNBUFFERED: "1",
      }),
    });
    const pid = child.pid;
    let tail = "";
    let diskFull = false;
    const listen = (chunk: Buffer) => {
      const text = tail.slice(-100) + chunk.toString("utf8");
      diskFull ||= /No space left on device|Errno 28\b/.test(text);
      tail = (tail + chunk.toString("utf8")).slice(-4000);
    };
    child.stdout?.on("data", listen);
    child.stderr?.on("data", listen);

    let force: NodeJS.Timeout | undefined;
    run.end = () => {
      signalGroup(pid, "SIGTERM");
      force = setTimeout(() => signalGroup(pid, "SIGKILL"), KILL_AFTER_MS);
    };
    if (run.stopped) run.end();

    slot().childPid = pid ?? null;
    endWithApp(() => slot().childPid);
    if (pid) void rememberChild(pid, model);

    let settled = false;
    const done = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(force);
      slot().childPid = null;
      if (code !== 0 && !run.stopped) console.error(`[downloads] acestep-download ended with ${code}:\n${tail}`);
      resolve({ code, diskFull });
    };
    child.on("error", () => done(null));
    // "exit" is uv. Anything of its group still alive is ended before "close".
    child.on("exit", () => signalGroup(pid, "SIGKILL"));
    child.on("close", done);
  });
}

async function removeFolder(model: PlanningModelName): Promise<boolean> {
  const folder = modelFolder(model);
  try {
    await fs.promises.rm(/*turbopackIgnore: true*/ folder, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch (err) {
    console.error("[downloads] could not remove unfinished files:", err);
    return false;
  }
}

// ── The lock file ───────────────────────────────────────────────────────────

const Process = z.object({ pid: z.number().int().min(2), startedAt: z.string().min(1).max(100) });
const Lock = z.object({ model: z.string().max(100), owner: Process, child: Process.nullable() });

function lockFile(): string {
  return enginePath("checkpoints", ".wavesmith-download.json");
}

/** Start time in UTC. It tells a process from a later one with the same number.
 *  Only that column is asked for: arguments can hold private things. */
async function startedAt(pid: number): Promise<string | null> {
  const ps = findProgram("ps") ?? "/bin/ps";
  const out = await readProgram(ps, ["-o", "lstart=", "-p", String(pid)], 5000, helperEnv({ TZ: "UTC", LC_ALL: "C" }));
  return out?.trim() || null;
}

async function takeLock(model: PlanningModelName): Promise<boolean> {
  const file = lockFile();
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
  const owner = { pid: process.pid, startedAt: (await startedAt(process.pid)) ?? "unknown" };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(/*turbopackIgnore: true*/ file, JSON.stringify({ model, owner, child: null }), { flag: "wx" });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if ((await clearLeftover()) === "in use") return false;
    }
  }
  return false;
}

async function rememberChild(pid: number, model: PlanningModelName): Promise<void> {
  const [mine, child] = await Promise.all([startedAt(process.pid), startedAt(pid)]);
  if (!child || slot().childPid !== pid) return;
  try {
    const file = lockFile();
    const body = JSON.stringify({ model, owner: { pid: process.pid, startedAt: mine ?? "unknown" }, child: { pid, startedAt: child } });
    fs.writeFileSync(/*turbopackIgnore: true*/ `${file}.tmp`, body);
    fs.renameSync(/*turbopackIgnore: true*/ `${file}.tmp`, file);
  } catch (err) {
    console.error("[downloads] could not record the download:", err);
  }
}

function releaseLock(): void {
  fs.rmSync(/*turbopackIgnore: true*/ lockFile(), { force: true });
}

/** A lock whose Wavesmith is gone: end its downloader if that still runs, and remove the lock. */
async function clearLeftover(): Promise<"free" | "in use"> {
  const file = lockFile();
  let text: string;
  try {
    const stat = fs.statSync(/*turbopackIgnore: true*/ file);
    if (stat.size > 4096) text = "";
    else text = fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8");
    // Another copy may be writing it at this moment.
    if (!text && Date.now() - stat.mtimeMs < 10_000) return "in use";
  } catch {
    return "free";
  }
  let lock: z.infer<typeof Lock> | null = null;
  try {
    lock = Lock.parse(JSON.parse(text));
  } catch {
    // Not ours, or damaged. It protects nothing.
  }
  if (lock) {
    if (lock.owner.pid !== process.pid && (await startedAt(lock.owner.pid)) === lock.owner.startedAt) return "in use";
    const { child, model } = lock;
    if (child && (await startedAt(child.pid)) === child.startedAt) {
      signalGroup(child.pid, "SIGTERM");
      for (let i = 0; i < 20 && (await startedAt(child.pid)) === child.startedAt; i++) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      signalGroup(child.pid, "SIGKILL");
    }
    const listed = isPlanningModel(model) ? PLANNING_MODELS.find((m) => m.name === model) : undefined;
    if (listed && !modelReady(listed.name)) {
      slot().last = {
        kind: "planning",
        model: listed.name,
        label: listed.label,
        state: "failed",
        completedBytes: folderBytes(modelFolder(listed.name)),
        totalBytes: listed.downloadBytes,
        message: INTERRUPTED,
      };
    }
  }
  // Unless another copy has replaced it meanwhile.
  try {
    if (fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8") !== text && text) return "in use";
  } catch {
    return "free";
  }
  releaseLock();
  return "free";
}

/** At start-up: finish off a download that a crashed Wavesmith left behind. */
export async function recoverDownloads(): Promise<void> {
  if (env.MOCK_ENGINE || !engineInstalled() || slot().run) return;
  await clearLeftover();
}

// ── Writing model ───────────────────────────────────────────────────────────

function prepareWriter(listed: { downloadBytes: number }): string | null {
  // Where Ollama usually keeps models. It may have been told another place.
  const folder = process.env.OLLAMA_MODELS || path.join(/*turbopackIgnore: true*/ os.homedir(), ".ollama", "models");
  return tooFull(listed.downloadBytes, freeBytes(folder), "on the disk where Ollama usually keeps its models");
}

async function runWriter(run: Run): Promise<End> {
  const hangUp = new AbortController();
  run.end = () => hangUp.abort();
  const ticks = setInterval(() => {
    if (readSetupStatus(env.dataDir).running) stop(run, { because: SETUP_BEGAN });
  }, 2000);
  try {
    await pullWriterModel(run.view.model, hangUp.signal, (completed, total) => {
      run.view.completedBytes = completed;
      // Ollama names the files one by one, so its total starts too small.
      run.view.totalBytes = Math.max(run.view.totalBytes, total);
    });
    return { state: "done", message: null };
  } catch (err) {
    if (run.stopped === "cancelled") {
      return { state: "cancelled", message: "Cancelled. Ollama keeps what has arrived and goes on from there if you download it again." };
    }
    if (run.stopped) return { state: "failed", message: run.stopped.because };
    return { state: "failed", message: err instanceof Error ? err.message : "The download stopped. Try again." };
  } finally {
    clearInterval(ticks);
  }
}
