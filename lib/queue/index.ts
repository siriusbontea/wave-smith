/**
 * lib/queue/index.ts — the in-process job queue (spec §8). Boring on purpose.
 *
 * Architecture: a module-level singleton in the Next.js server process, cached
 * on globalThis so dev-mode HMR never spawns duplicate workers. Lazy init on
 * first API hit. Concurrency 1 toward the engine (one GPU, serial generation).
 *
 * Data flow for a generate job:
 *   enqueue(payload) → jobs row (queued) → worker picks it up (running)
 *   → ensure engine ready (warmUp if lazily booted) → engine.generate()
 *   → poll engine.getTask() every pollMs, persisting progress
 *   → on success: download each take into DATA_DIR/audio/<songId>/,
 *     insert one songs row per take (shared variationGroupId) → job succeeded
 *   → on failure/timeout: job failed with an actionable message.
 *
 * A hosted engine makes one take at a time, and each may be charged. Every take
 * is saved as it arrives (file, song row and job result together). A job that
 * then ends early is "succeeded" with `result.message` saying what is missing:
 * there are songs to open, and the queue strip shows the message as a warning.
 * With no song it is "failed". The local engine stays all or nothing.
 *
 * Which engine: asked once, when a generate job starts (lib/engine/choice.ts).
 * The choice at the time of the click is stored with the job, and a job goes to
 * a hosted service only when both agree: switching engines must not send a
 * waiting song to a company the person had not chosen for it.
 *
 * Restart semantics (spec §8): on boot, re-enqueue rows left "queued" and fail
 * orphaned "running" rows — the engine task they were tracking is lost to us
 * (its in-memory store may also have restarted), so honesty beats guessing.
 * A job for a hosted service is never sent, or sent again, by a restart.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { asc, and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { hostedEngineInUse, resolveEngine } from "@/lib/engine/choice";
import { explainStop } from "@/lib/engine/hosted";
import {
  HOSTED_ENGINES,
  isHostedEngineId,
  needsLocalEngine,
  type HostedEngineId,
  type MusicEngine,
} from "@/lib/engine/hosted-catalog";
import { isErrorNamed } from "@/lib/error-name";
import {
  ENGINE_NOT_RUNNING,
  EngineOfflineError,
  type EngineClient,
  type EngineTake,
  type EngineTaskStatus,
  type GenerateRequest,
} from "@/lib/engine/types";
import { env } from "@/lib/env";
import { separateStems } from "@/lib/audio/demucs";
import { alignLyrics } from "@/lib/audio/align";
import { transcribeToMidi, type MidiSource } from "@/lib/audio/basic-pitch";
import { getSong, listStemsForSong, songAudioAbsPath } from "@/lib/songs/queries";
import { padSilenceSeconds, probeDurationSeconds, removePaddedFile } from "@/lib/audio/ffmpeg";
import { prepareGenerateJob, type PreparedGenerateJob } from "@/lib/queue/prepare-generate";
import { DEMO_EDIT_NOTE, EXTEND_LENGTH_ERROR, extendGrew } from "@/lib/songs/extend-check";
import {
  BASE_DIT_MODEL,
  BASE_GUIDANCE_SCALE,
  BASE_INFERENCE_STEPS,
  BASE_MODEL_MISSING,
  TURBO_DIT_MODEL,
  baseModelOnDisk,
} from "@/lib/engine/base-model";
import { planningLoad } from "@/lib/engine/planning-model";
import { NO_HOSTED_FORGE_DURING_SETUP } from "@/lib/setup/progress";
import { readSetupStatus } from "@/lib/setup/status";
import { timingsToLrc } from "@/lib/lyrics/timings";
import { matchesIdempotencyKey, readIdempotencyKey } from "@/lib/queue/idempotency";

export { prepareGenerateJob } from "@/lib/queue/prepare-generate";
export type { PreparedGenerateJob } from "@/lib/queue/prepare-generate";

/** Payload of a "generate" job (validated by the /api/generate zod schema). */
export interface GenerateJobPayload {
  prompt: string;
  lyrics: string;
  instrumental: boolean;
  durationS?: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: string;
  vocalLanguage?: string;
  variations: number;
  /** Optional user seed — take i uses seed+i for reproducible variation sets. */
  seed?: number;
  /** Same key inside the idempotency window is one click, not a second song. */
  idempotencyKey?: string;
  /** The engine selected in Settings when the job was queued, or the one that ran it. Set by the queue. */
  musicEngine?: MusicEngine;
  /**
   * Section repaint or extend. The route fills srcAudioPath from the library
   * row — clients never send a filesystem path.
   */
  edit?: {
    kind: "repaint" | "extend";
    parentSongId: string;
    srcAudioPath: string;
    repaintingStart: number;
    repaintingEnd: number;
    /** Absolute target length for extend. Omitted for an in-place repaint. */
    targetDurationS?: number;
    sectionLabel?: string;
  };
}

/** Payload of a "stems" job — separate one song into four tracks. */
export interface StemsJobPayload {
  songId: string;
  idempotencyKey?: string;
}

/** Payload of a "midi" job — transcribe master or one stem to MIDI. */
export interface MidiJobPayload {
  songId: string;
  source: MidiSource;
  idempotencyKey?: string;
}

/** Payload of an "align" job — time the lyrics against the vocal or the mix. */
export interface AlignJobPayload {
  songId: string;
  vocalLanguage: string;
  idempotencyKey?: string;
}

export interface EnqueueResult {
  id: string;
  /** True when this call reused a job from the same click key. */
  merged: boolean;
}

const STOPPED_WHILE_WAITING = "Stopped while it waited, so nothing was made.";
/** Two runs, stopped during Make it longer: that song's models loaded to the end, then the usual ones.
 *  9.5 and 10.3 minutes on one Mac with 32 GB (docs/ENGINE_NOTES.md §9a). */
const LEFTOVER_TIME =
  "On a Mac with a slow disk that took about 10 minutes after Make it longer. To end it sooner, open Terminal on the computer and type wavesmith stop, then wavesmith start.";
const STOPPED_WHILE_LOADING = `Stopped before the music began, so nothing was made. The music engine first loads its models to the end, and the next song waits for that. ${LEFTOVER_TIME}`;
const LEFTOVER_LOAD = `Waiting. The music engine is still loading models for the song that was stopped. ${LEFTOVER_TIME} Then forge this song again.`;

/** Measured 2026-12-24 (docs/ENGINE_NOTES.md §9a). */
const LOADING_MODELS =
  "Loading the engine's models. This happens for the first song after a start. On a Mac with 32 GB and a slow external disk it took 3 to 5 minutes...";
const LOADING_BASE =
  "Loading a second music model for the longer song. The usual one leaves memory only when the second is ready...";

export interface QueueOptions {
  /** Use this one for every job (tests). Otherwise Settings decides. */
  engine?: EngineClient;
  /** Engine poll interval (default 1000 ms; tests use ~10 ms). */
  pollMs?: number;
  /** Absolute per-job budget. Must exceed the engine's own 600 s watchdog —
   *  also catches expired/unknown task ids that poll as "queued" forever. */
  timeoutMs?: number;
}

export class Queue {
  private fixedEngine: EngineClient | undefined;
  private pollMs: number;
  private timeoutMs: number;
  private working = false;
  /** Ephemeral per-job stage text for the UI (lost on restart — progress isn't). */
  readonly stages = new Map<string, string>();
  /** The hosted job that is running, once its task exists. */
  private hostedTask: { jobId: string; engine: EngineClient; taskId: string } | null = null;
  private stopAsked = new Set<string>();
  /** The job on this computer that can still be called off: it waits, or models load for it. */
  private callOff: { jobId: string; now: () => void } | null = null;
  /** Models go on loading for a job that was stopped: the engine cannot give up a load. */
  private leftoverLoad: Promise<void> | null = null;

  constructor(opts: QueueOptions = {}) {
    this.fixedEngine = opts.engine;
    this.pollMs = opts.pollMs ?? 1000;
    this.timeoutMs = opts.timeoutMs ?? 900_000;
    this.recover();
  }

  /** Boot recovery — see module header. */
  private recover(): void {
    this.recoverHosted();
    db.update(schema.jobs)
      .set({
        status: "failed",
        error: "Interrupted by an app restart — please forge again.",
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.status, "running"))
      .run();
    // queued rows simply remain queued; ensureWorker() below picks them up.
    this.ensureWorker();
  }

  /** Jobs for a hosted service: say what may be charged, keep what was saved, send nothing. */
  private recoverHosted(): void {
    for (const status of ["queued", "running"] as const) {
      for (const job of db.select().from(schema.jobs).where(eq(schema.jobs.status, status)).all()) {
        const hosted = hostedEngineOfJob(job);
        if (!hosted) continue;
        const { name, company } = HOSTED_ENGINES[hosted];
        if (status === "queued") {
          this.fail(
            job.id,
            `Wavesmith was restarted before this song was started, so nothing was sent to ${name}. Forge it again if you still want it.`,
          );
          continue;
        }
        const saved = readSaved(job.result);
        if (saved && saved.songIds.length > 0) {
          this.finishHosted(
            job.id,
            saved,
            `Wavesmith was restarted before the rest was finished. Any song that was not saved yet is lost, and ${company} may still charge for it.`,
          );
        } else {
          this.fail(
            job.id,
            `Wavesmith was restarted while ${name} was making this. No song was saved, and ${company} may still charge for this forge. Forging again sends a new request.`,
          );
        }
      }
    }
  }

  private fail(jobId: string, error: string): void {
    db.update(schema.jobs)
      .set({ status: "failed", error, finishedAt: Date.now() })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  /**
   * Ends a forge with a hosted engine at any time. Work on this computer ends only
   * while it waits or while models load: the local engine has no request that gives
   * up a song it has begun, and "local" says so.
   */
  stop(jobId: string): "stopping" | "missing" | "finished" | "local" {
    const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
    if (!job) return "missing";
    if (job.status !== "queued" && job.status !== "running") return "finished";
    if (!this.canStop(job)) return "local";
    const hosted = hostedEngineOfJob(job);
    if (job.status === "queued") {
      this.fail(jobId, hosted ? explainStop("stopped", "nothing", hosted) : STOPPED_WHILE_WAITING);
    } else if (!hosted) {
      this.stopAsked.add(jobId);
      this.callOff?.now();
    } else {
      this.stopAsked.add(jobId);
      if (this.hostedTask?.jobId === jobId) this.hostedTask.engine.stop?.(this.hostedTask.taskId);
    }
    return "stopping";
  }

  /** Whether Stop does something for this job now. */
  canStop(job: { id: string; type: string; status: string; payload: string }): boolean {
    if (job.status === "queued") return true;
    return job.status === "running" && (hostedEngineOfJob(job) !== null || this.callOff?.jobId === job.id);
  }

  /** Waits for `work`, or for Stop. The work itself goes on. */
  private async unlessStopped<T>(jobId: string, work: Promise<T>): Promise<T> {
    work.catch(() => {}); // After a stop nobody listens to it any more.
    const stopped = new Promise<never>((_, reject) => {
      this.callOff = { jobId, now: () => reject(new Error(STOPPED_WHILE_WAITING)) };
    });
    try {
      return await Promise.race([work, stopped]);
    } finally {
      this.callOff = null;
    }
  }

  /** Waits for a load. After a stop it goes on, then `undo` runs, and the next job here waits for both. */
  private async loadModels(jobId: string, load: Promise<void>, undo?: () => Promise<void>): Promise<void> {
    try {
      await this.unlessStopped(jobId, load);
    } catch (err) {
      if (this.stopAsked.has(jobId)) {
        const rest: Promise<void> = load
          .then(undo)
          .catch((loadErr) => console.error("[queue] a load ended badly after its job was stopped:", loadErr))
          .finally(() => {
            this.leftoverLoad = null;
          });
        this.leftoverLoad = rest;
        throw new Error(STOPPED_WHILE_LOADING);
      }
      throw err;
    }
  }

  /** One heavy thing at a time, also after a stop. */
  private async afterLeftoverLoad(jobId: string): Promise<void> {
    if (!this.leftoverLoad) return;
    this.stages.set(jobId, LEFTOVER_LOAD);
    await this.unlessStopped(jobId, this.leftoverLoad);
  }

  enqueue(type: "generate", payload: GenerateJobPayload): string;
  enqueue(type: "stems", payload: StemsJobPayload): string;
  enqueue(type: "midi", payload: MidiJobPayload): string;
  enqueue(type: "align", payload: AlignJobPayload): string;
  enqueue(
    type: "generate" | "stems" | "midi" | "align",
    payload: GenerateJobPayload | StemsJobPayload | MidiJobPayload | AlignJobPayload,
  ): string {
    return this.submit(type as "generate", payload as GenerateJobPayload).id;
  }

  /** Like enqueue, but reports whether the click key reused an existing job. */
  submit(type: "generate", payload: GenerateJobPayload): EnqueueResult;
  submit(type: "stems", payload: StemsJobPayload): EnqueueResult;
  submit(type: "midi", payload: MidiJobPayload): EnqueueResult;
  submit(type: "align", payload: AlignJobPayload): EnqueueResult;
  submit(
    type: "generate" | "stems" | "midi" | "align",
    payload: GenerateJobPayload | StemsJobPayload | MidiJobPayload | AlignJobPayload,
  ): EnqueueResult {
    const serialized = JSON.stringify(
      type === "generate" ? { ...payload, musicEngine: hostedEngineInUse() ?? "local" } : payload,
    );
    const incomingKey = readIdempotencyKey(serialized);
    if (incomingKey) {
      const now = Date.now();
      const rows = db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.type, type as "generate"))
        .all();
      const twin = rows.find((job) =>
        matchesIdempotencyKey(readIdempotencyKey(job.payload), incomingKey, now - job.createdAt),
      );
      if (twin) return { id: twin.id, merged: true };
    }

    const id = crypto.randomUUID();
    const songId =
      type === "stems"
        ? (payload as StemsJobPayload).songId
        : type === "midi"
          ? (payload as MidiJobPayload).songId
          : type === "align"
            ? (payload as AlignJobPayload).songId
            : ((payload as GenerateJobPayload).edit?.parentSongId ?? null);
    db.insert(schema.jobs)
      .values({
        id,
        type,
        status: "queued",
        payload: serialized,
        songId,
        createdAt: Date.now(),
      })
      .run();
    this.ensureWorker();
    return { id, merged: false };
  }

  /** Single-flight worker loop: drains queued jobs strictly one at a time.
   *  The loop promise must NEVER reject — an unhandled rejection would kill
   *  the server process — so every iteration is individually guarded. */
  private ensureWorker(): void {
    if (this.working) return;
    this.working = true;
    void (async () => {
      try {
        for (;;) {
          const job = db
            .select()
            .from(schema.jobs)
            .where(eq(schema.jobs.status, "queued"))
            .orderBy(asc(schema.jobs.createdAt))
            .limit(1)
            .get();
          if (!job) break;
          try {
            await this.runJob(job);
          } catch (err) {
            // runJob handles its own failures; this guards the guard (e.g. a
            // db error while writing the failure row).
            console.error(`[queue] job ${job.id} crashed outside runJob:`, err);
          }
        }
      } catch (err) {
        console.error("[queue] worker loop error:", err);
      } finally {
        this.working = false;
      }
    })();
  }

  private async runJob(job: typeof schema.jobs.$inferSelect): Promise<void> {
    db.update(schema.jobs)
      .set({ status: "running", startedAt: Date.now(), progress: 0 })
      .where(eq(schema.jobs.id, job.id))
      .run();
    try {
      if (job.type === "generate") {
        await this.runGenerate(job.id, JSON.parse(job.payload) as GenerateJobPayload);
        return;
      }
      await this.afterLeftoverLoad(job.id);
      if (job.type === "stems") {
        await this.runStems(job.id, JSON.parse(job.payload) as StemsJobPayload);
      } else if (job.type === "midi") {
        await this.runMidi(job.id, JSON.parse(job.payload) as MidiJobPayload);
      } else if (job.type === "align") {
        await this.runAlign(job.id, JSON.parse(job.payload) as AlignJobPayload);
      } else {
        throw new Error(`Unsupported job type: ${job.type}`);
      }
    } catch (err) {
      const message =
        isErrorNamed(err, "EngineOfflineError")
          ? ENGINE_NOT_RUNNING
          : err instanceof Error
            ? err.message
            : "Unknown error";
      db.update(schema.jobs)
        .set({ status: "failed", error: message, finishedAt: Date.now() })
        .where(eq(schema.jobs.id, job.id))
        .run();
    } finally {
      this.stages.delete(job.id);
      this.stopAsked.delete(job.id);
    }
  }

  private async runGenerate(jobId: string, payload: GenerateJobPayload): Promise<void> {
    // 1. Engine readiness. A lazily-booted engine needs the explicit warm-up
    //    (thread-executor path keeps /health live; pins the 1.7B LM).
    this.stages.set(jobId, "Checking engine...");
    const { engine, hosted } = this.fixedEngine ? { engine: this.fixedEngine, hosted: null } : resolveEngine();
    const editing = payload.edit;
    if (hosted) refuseForHosted(payload, hosted);
    else if (isHostedEngineId(payload.musicEngine)) {
      // Switched back while it waited. From here on this is a local job.
      payload.musicEngine = "local";
      db.update(schema.jobs).set({ payload: JSON.stringify(payload) }).where(eq(schema.jobs.id, jobId)).run();
    }
    if (!hosted) await this.afterLeftoverLoad(jobId);
    let health = hosted ? await engine.health() : await this.unlessStopped(jobId, engine.health());
    // It ends: the engine comes up, its program ends, or its time is over (lib/engine/booting.ts).
    while (health.booting) {
      this.stages.set(jobId, "The music engine is still starting. Your song begins when it is up.");
      health = await this.unlessStopped(jobId, sleep(this.pollMs).then(() => engine.health()));
    }
    if (health.state === "offline") {
      throw health.problem ? new Error(health.problem) : new EngineOfflineError();
    }

    const extending = editing?.kind === "extend";
    // Extend swaps slot 1 to base (one DiT resident). A prior warmUp would
    // load turbo only to unload it. useDitModel also names the planning model.
    let restoreTurbo = false;
    // Set when this job makes the engine load models and the wanted one is not whole.
    let note: string | null = null;
    const loadNote = async () => (env.MOCK_ENGINE ? null : (await planningLoad()).note);
    let paddedPath: string | null = null;
    if (extending) {
      if (!env.MOCK_ENGINE && !baseModelOnDisk()) {
        throw new Error(BASE_MODEL_MISSING);
      }
      this.stages.set(jobId, LOADING_BASE);
      note = await this.unlessStopped(jobId, loadNote());
      await this.loadModels(jobId, engine.useDitModel(BASE_DIT_MODEL), () => engine.useDitModel(TURBO_DIT_MODEL));
      restoreTurbo = true;
    } else if (!hosted && (!health.modelsInitialized || !health.llmInitialized)) {
      // Warm up when EITHER component is missing: skipping warmUp while only the
      // LM is unloaded would let the engine lazy-load the small 0.6B model
      // instead of the pinned 1.7B (the silent-downgrade trap, ENGINE_NOTES §2).
      note = await this.unlessStopped(jobId, loadNote());
      this.stages.set(jobId, `${LOADING_MODELS} ${note ?? ""}`.trim());
      await this.loadModels(jobId, engine.warmUp());
    }

    try {
      await this.runGenerateBody(jobId, engine, hosted, payload, editing, extending, note, (filePath) => {
        paddedPath = filePath;
      });
    } finally {
      removePaddedFile(paddedPath);
      if (restoreTurbo) {
        this.stages.set(jobId, "Restoring the turbo model...");
        try {
          await engine.useDitModel(TURBO_DIT_MODEL);
        } catch (err) {
          console.error("[queue] failed to restore turbo after extend:", err);
        }
      }
    }
  }

  private async runGenerateBody(
    jobId: string,
    engine: EngineClient,
    hosted: HostedEngineId | null,
    payload: GenerateJobPayload,
    editing: GenerateJobPayload["edit"],
    extending: boolean,
    note: string | null,
    rememberPad: (path: string) => void,
  ): Promise<void> {
    let parentTitle: string | null = null;
    if (editing) {
      const parent = getSong(editing.parentSongId);
      if (!parent) throw new Error("Original song is gone — can't edit it.");
      if (!fs.existsSync(editing.srcAudioPath)) {
        throw new Error("Original audio is missing on disk — can't edit this song.");
      }
      parentTitle = parent.title;
    }

    const variations = editing ? 1 : Math.max(1, Math.min(4, payload.variations));
    const seeds = expandSeeds(payload.seed, variations);
    const forge = prepareGenerateJob(payload);
    // Edits always send the lyric text (or the instrumental sentinel). Empty
    // lyrics must not flip on Simple Mode — that would ignore the source audio.
    let srcAudioPath = editing?.srcAudioPath;
    if (extending && editing?.targetDurationS && srcAudioPath && !env.MOCK_ENGINE) {
      const parent = getSong(editing.parentSongId);
      const sourceDuration = parent?.durationS ?? 0;
      const padS = editing.targetDurationS - sourceDuration;
      if (padS > 0) {
        this.stages.set(jobId, "Preparing the continuation...");
        // v0.1.8 complete keeps the uploaded length. A silent tail is the canvas.
        const padded = await padSilenceSeconds(srcAudioPath, padS);
        rememberPad(padded);
        srcAudioPath = padded;
      }
    }
    const req: GenerateRequest = {
      prompt: forge.prompt,
      lyrics: payload.instrumental || (editing && !forge.lyrics.trim()) ? "[inst]" : forge.lyrics,
      simpleMode: editing ? false : forge.simpleMode,
      durationS: payload.durationS,
      bpm: payload.bpm,
      keyScale: payload.keyScale,
      timeSignature: payload.timeSignature,
      vocalLanguage: forge.vocalLanguage,
      lockVocalLanguage: forge.lockVocalLanguage,
      batchSize: variations,
      seeds,
      ...(editing?.kind === "repaint"
        ? {
            taskType: "repaint" as const,
            srcAudioPath: editing.srcAudioPath,
            repaintingStart: editing.repaintingStart,
            repaintingEnd: editing.repaintingEnd,
            repaintStrength: 0.8,
          }
        : {}),
      ...(extending && editing
        ? {
            taskType: "complete" as const,
            ditModel: BASE_DIT_MODEL,
            srcAudioPath,
            inferenceSteps: BASE_INFERENCE_STEPS,
            guidanceScale: BASE_GUIDANCE_SCALE,
            thinking: false,
          }
        : {}),
    };
    if (hosted) {
      // Queued before setup was started again: the installer may close this app when it ends.
      if (readSetupStatus(env.dataDir).running) throw new Error(`${NO_HOSTED_FORGE_DURING_SETUP} Nothing was sent.`);
      if (this.stopAsked.has(jobId)) throw new Error(explainStop("stopped", "nothing", hosted));
      if (hostedEngineInUse() !== hosted) throw new Error(explainStop("switched", "nothing", hosted));
    }
    const { taskId } = await engine.generate(req);
    try {
      if (hosted) {
        this.hostedTask = { jobId, engine, taskId };
        if (this.stopAsked.has(jobId)) engine.stop?.(taskId);
        await this.collectHosted(jobId, taskId, { engine, hosted, payload, forge, variations });
      } else {
        await this.collect(jobId, taskId, { engine, payload, forge, seeds, variations, parentTitle, note });
      }
    } finally {
      this.hostedTask = null;
      // Also after a timeout: a hosted request must not go on being paid for.
      engine.release?.(taskId);
    }
  }

  /** Waits for the task, then saves its takes. */
  private async collect(
    jobId: string,
    taskId: string,
    context: {
      engine: EngineClient;
      payload: GenerateJobPayload;
      forge: PreparedGenerateJob;
      seeds: number[];
      variations: number;
      parentTitle: string | null;
      note: string | null;
    },
  ): Promise<void> {
    const { engine, payload, forge, seeds, variations, parentTitle, note } = context;
    const editing = payload.edit;

    // 3. Poll to terminal state, persisting progress for the queue-strip UI.
    //    Transient poll failures are tolerated (a multi-minute render must not
    //    die because one 1s status request hiccuped) — only consecutive
    //    failures beyond the budget fail the job.
    const deadline = Date.now() + Math.max(this.timeoutMs, engine.taskBudgetMs?.(variations) ?? 0);
    let consecutivePollFailures = 0;
    let status = await engine.getTask(taskId);
    for (;;) {
      if (status.state !== "queued" && status.state !== "running") break;
      if (Date.now() > deadline) {
        throw new Error("Generation timed out — the engine may have restarted mid-job. Try forging again.");
      }
      db.update(schema.jobs)
        .set({ progress: status.progress })
        .where(eq(schema.jobs.id, jobId))
        .run();
      if (status.stage) this.stages.set(jobId, status.stage);
      await sleep(this.pollMs);
      try {
        status = await engine.getTask(taskId);
        consecutivePollFailures = 0;
      } catch (err) {
        consecutivePollFailures += 1;
        if (consecutivePollFailures >= 5) throw err;
      }
    }
    if (status.state === "failed") {
      throw new Error(status.error ?? "Engine generation failed");
    }

    if (status.takes.length === 0) {
      // Belt-and-braces: the client already maps this to failed, but the queue
      // owns job semantics — a "success" with no audio must never reach users.
      throw new Error("Engine reported success but returned no audio files — try forging again.");
    }

    // 4. Materialize takes in two phases so a mid-batch download failure can't
    //    half-populate the library: (A) download EVERY take to disk; (B) only
    //    then insert the songs rows. On any download error, remove what
    //    arrived and fail the whole job — variations are one atomic forge.
    this.stages.set(jobId, "Saving songs...");
    const variationGroupId = crypto.randomUUID();
    const staged: Array<{ songId: string; relPath: string; absPath: string }> = [];
    const createdDirs: string[] = [];
    try {
      for (const take of status.takes) {
        const songId = crypto.randomUUID();
        const relPath = path.join(/*turbopackIgnore: true*/ songId, `take.${take.fileExt}`);
        const absPath = path.join(/*turbopackIgnore: true*/ env.audioDir, relPath);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        createdDirs.push(path.dirname(absPath)); // track BEFORE download: a failed take's dir is litter too
        await engine.downloadAudio(take.fileUrl, absPath);
        staged.push({ songId, relPath, absPath });
      }
    } catch (err) {
      for (const dir of createdDirs) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      throw err;
    }

    let observedExtendS: number | null = null;
    if (editing?.kind === "extend" && editing.targetDurationS) {
      const probed = env.MOCK_ENGINE ? null : await probeDurationSeconds(staged[0]!.absPath);
      const reported = status.takes[0]?.durationS ?? null;
      if (
        !extendGrew({
          mockEngine: env.MOCK_ENGINE,
          targetDurationS: editing.targetDurationS,
          reportedDurationS: reported,
          probedDurationS: probed,
        })
      ) {
        for (const dir of createdDirs) fs.rmSync(dir, { recursive: true, force: true });
        if (env.MOCK_ENGINE) {
          this.markDemoUnchanged(jobId, editing);
          return;
        }
        throw new Error(EXTEND_LENGTH_ERROR);
      }
      observedExtendS = !env.MOCK_ENGINE && probed != null ? probed : reported;
    }

    // Demo repaint copies the sample clip. Saving it as a new song looks like
    // a real edit, so the job ends with a note and no child row.
    if (env.MOCK_ENGINE && editing?.kind === "repaint") {
      for (const dir of createdDirs) fs.rmSync(dir, { recursive: true, force: true });
      this.markDemoUnchanged(jobId, editing);
      return;
    }

    const songIds: string[] = [];
    for (const [i, take] of status.takes.entries()) {
      const { songId, relPath } = staged[i]!;
      const title = editing
        ? deriveEditTitle(parentTitle ?? forge.prompt, editing)
        : deriveTitle(forge.prompt, i, status.takes.length);
      const tags = JSON.stringify(deriveTags(forge.prompt));
      db.insert(schema.songs)
        .values({
          id: songId,
          title,
          prompt: forge.prompt,
          lyrics: payload.instrumental ? null : (take.finalLyrics ?? (forge.lyrics || null)),
          tags,
          bpm: take.bpm !== null ? Math.round(take.bpm) : null,
          keyScale: take.keyScale,
          timeSignature: take.timeSignature,
          durationS: i === 0 && observedExtendS != null ? observedExtendS : take.durationS,
          // Our per-take seed, not the engine-reported one (belt: the client
          // also splits the batch seed_value, but ours is authoritative).
          seed: seeds[i] !== undefined ? String(seeds[i]) : (take.seed ?? null),
          model: take.ditModel ?? "unknown",
          variationGroupId,
          audioPath: relPath,
          lrc: null, // not available over REST (M0) — see ENGINE_NOTES §7
          qualityScore: null, // not available over REST (M0)
          artSeed: artSeedFor(songId, title, tags),
          createdAt: Date.now(),
          parentSongId: editing?.parentSongId ?? null,
          editKind: editing?.kind ?? null,
        })
        .run();
      songIds.push(songId);
    }

    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({
          songIds,
          variationGroupId,
          ...(editing
            ? { parentSongId: editing.parentSongId, editKind: editing.kind }
            : {}),
          ...(note ? { note } : {}),
        }),
        songId: songIds[0] ?? null,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  /**
   * Waits for a hosted task and saves each take as soon as it is whole. What is
   * saved stays saved, whatever happens to the next take or to Wavesmith.
   */
  private async collectHosted(
    jobId: string,
    taskId: string,
    context: {
      engine: EngineClient;
      hosted: HostedEngineId;
      payload: GenerateJobPayload;
      forge: PreparedGenerateJob;
      variations: number;
    },
  ): Promise<void> {
    const { engine, hosted, payload, forge, variations } = context;
    const saved: SavedTakes = { songIds: [], variationGroupId: crypto.randomUUID(), requested: variations };
    const deadline = Date.now() + Math.max(this.timeoutMs, engine.taskBudgetMs?.(variations) ?? 0);
    let seen = 0;
    let timedOut = false;
    let status: EngineTaskStatus;

    for (;;) {
      status = await engine.getTask(taskId);
      for (const take of status.takes.slice(seen)) {
        seen += 1;
        try {
          await this.saveHostedTake(jobId, engine, take, saved, payload, forge);
        } catch (err) {
          console.error("[queue] could not save a finished take:", err);
          engine.stop?.(taskId);
        }
      }
      if (status.state === "succeeded" || status.state === "failed") break;
      if (Date.now() > deadline) {
        // Hang up, then look once more: a take may have arrived meanwhile.
        if (Date.now() > deadline + 60_000) break;
        timedOut = true;
        engine.stop?.(taskId);
      }
      db.update(schema.jobs).set({ progress: status.progress }).where(eq(schema.jobs.id, jobId)).run();
      if (status.stage) this.stages.set(jobId, status.stage);
      await sleep(this.pollMs);
    }

    if (saved.songIds.length >= variations) return this.finishHosted(jobId, saved, null);
    const reason = explainShortfall(status, { hosted, asked: variations, saved: saved.songIds.length, lost: seen - saved.songIds.length, timedOut });
    if (saved.songIds.length === 0) throw new Error(reason);
    this.finishHosted(jobId, saved, reason);
  }

  private async saveHostedTake(
    jobId: string,
    engine: EngineClient,
    take: EngineTake,
    saved: SavedTakes,
    payload: GenerateJobPayload,
    forge: PreparedGenerateJob,
  ): Promise<void> {
    const songId = crypto.randomUUID();
    const relPath = path.join(/*turbopackIgnore: true*/ songId, `take.${take.fileExt}`);
    const absPath = path.join(/*turbopackIgnore: true*/ env.audioDir, relPath);
    const title = deriveTitle(forge.prompt, saved.songIds.length, saved.requested);
    const tags = JSON.stringify(deriveTags(forge.prompt));
    const songIds = [...saved.songIds, songId];
    try {
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      await engine.downloadAudio(take.fileUrl, absPath);
      // The song and the job's record of it: after a crash, both or neither.
      db.transaction((tx) => {
        tx.insert(schema.songs)
          .values({
            id: songId,
            title,
            prompt: forge.prompt,
            lyrics: payload.instrumental ? null : (take.finalLyrics ?? (forge.lyrics || null)),
            tags,
            bpm: take.bpm,
            keyScale: take.keyScale,
            timeSignature: take.timeSignature,
            durationS: take.durationS,
            // A hosted service is not sent a seed, so there is none to record.
            seed: null,
            model: take.ditModel ?? "unknown",
            variationGroupId: saved.variationGroupId,
            audioPath: relPath,
            artSeed: artSeedFor(songId, title, tags),
            createdAt: Date.now(),
          })
          .run();
        tx.update(schema.jobs)
          .set({ result: JSON.stringify({ ...saved, songIds }), songId: songIds[0] })
          .where(eq(schema.jobs.id, jobId))
          .run();
      });
    } catch (err) {
      fs.rmSync(path.dirname(absPath), { recursive: true, force: true });
      throw err;
    }
    saved.songIds = songIds;
  }

  /** `reason`: why there are fewer songs than were asked for. */
  private finishHosted(jobId: string, saved: SavedTakes, reason: string | null): void {
    const n = saved.songIds.length;
    const message =
      reason === null || n >= saved.requested
        ? null
        : `${n} of ${saved.requested} songs ${n === 1 ? "was" : "were"} made and saved. ${reason}`;
    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({ ...saved, ...(message ? { message } : {}) }),
        songId: saved.songIds[0] ?? null,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  /** Demo edits do not get a child row. The sample clip is unchanged. */
  private markDemoUnchanged(
    jobId: string,
    editing: NonNullable<GenerateJobPayload["edit"]>,
  ): void {
    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({
          songIds: [],
          demoUnchanged: true,
          message: DEMO_EDIT_NOTE,
          parentSongId: editing.parentSongId,
          editKind: editing.kind,
        }),
        songId: editing.parentSongId,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  private async runStems(jobId: string, payload: StemsJobPayload): Promise<void> {
    const song = getSong(payload.songId);
    if (!song) throw new Error("Song not found — it may have been deleted.");
    const masterAbs = songAudioAbsPath(song);
    if (!masterAbs || !fs.existsSync(masterAbs)) {
      throw new Error("Master audio missing on disk — cannot separate stems.");
    }

    // Replace any prior stems for this song (re-run is allowed).
    db.delete(schema.stems).where(eq(schema.stems.songId, payload.songId)).run();

    const stemAbs = await separateStems(masterAbs, payload.songId, (fraction, stage) => {
      db.update(schema.jobs).set({ progress: fraction }).where(eq(schema.jobs.id, jobId)).run();
      this.stages.set(jobId, stage);
    });

    const stemIds: string[] = [];
    const now = Date.now();
    for (const [stemName, absPath] of Object.entries(stemAbs)) {
      const id = crypto.randomUUID();
      const relPath = path.relative(env.audioDir, absPath);
      db.insert(schema.stems)
        .values({
          id,
          songId: payload.songId,
          stemName: stemName as "vocals" | "drums" | "bass" | "other",
          path: relPath,
          createdAt: now,
        })
        .run();
      stemIds.push(id);
    }

    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({ stemIds, songId: payload.songId }),
        songId: payload.songId,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  private async runMidi(jobId: string, payload: MidiJobPayload): Promise<void> {
    const song = getSong(payload.songId);
    if (!song) throw new Error("Song not found — it may have been deleted.");

    let inputAbs: string | null = null;
    if (payload.source === "master") {
      inputAbs = songAudioAbsPath(song);
    } else {
      const stem = listStemsForSong(payload.songId).find((s) => s.stemName === payload.source);
      if (!stem) {
        throw new Error(`Stem "${payload.source}" not ready — generate stems first, or transcribe from master.`);
      }
      inputAbs = path.resolve(/*turbopackIgnore: true*/ env.audioDir, stem.path);
      if (!inputAbs.startsWith(env.audioDir + path.sep) || !fs.existsSync(/*turbopackIgnore: true*/ inputAbs)) {
        throw new Error(`Stem audio missing on disk for "${payload.source}".`);
      }
    }
    if (!inputAbs || !fs.existsSync(/*turbopackIgnore: true*/ inputAbs)) {
      throw new Error("Source audio missing on disk — cannot transcribe to MIDI.");
    }

    const midiAbs = await transcribeToMidi(inputAbs, payload.songId, payload.source, (fraction, stage) => {
      db.update(schema.jobs).set({ progress: fraction }).where(eq(schema.jobs.id, jobId)).run();
      this.stages.set(jobId, stage);
    });

    const id = crypto.randomUUID();
    const relPath = path.relative(env.audioDir, midiAbs);
    const now = Date.now();
    db.delete(schema.midiTracks)
      .where(
        and(eq(schema.midiTracks.songId, payload.songId), eq(schema.midiTracks.source, payload.source)),
      )
      .run();

    db.insert(schema.midiTracks)
      .values({
        id,
        songId: payload.songId,
        source: payload.source,
        path: relPath,
        createdAt: now,
      })
      .run();

    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({ midiId: id, songId: payload.songId, source: payload.source }),
        songId: payload.songId,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }

  private async runAlign(jobId: string, payload: AlignJobPayload): Promise<void> {
    const song = getSong(payload.songId);
    if (!song) throw new Error("Song not found — it may have been deleted.");
    const lyrics = song.lyrics?.trim() ?? "";
    if (!lyrics || lyrics === "[inst]" || lyrics === "[instrumental]") {
      throw new Error("Add lyrics before timing them. Instrumentals have nothing to align.");
    }
    const vocals = listStemsForSong(payload.songId).find((stem) => stem.stemName === "vocals");
    const audioAbs = vocals ? path.resolve(/*turbopackIgnore: true*/ env.audioDir, vocals.path) : songAudioAbsPath(song);
    if (!audioAbs || !fs.existsSync(audioAbs)) {
      throw new Error("Audio is missing on disk — can't time the lyrics.");
    }
    this.stages.set(
      jobId,
      vocals
        ? "Aligning lyrics to the vocal stem..."
        : "Aligning lyrics to the mix (generate stems first for a cleaner vocal)...",
    );
    db.update(schema.jobs).set({ progress: 0.15 }).where(eq(schema.jobs.id, jobId)).run();
    const timings = await alignLyrics({
      audioAbs,
      lyrics,
      language: payload.vocalLanguage || "en",
      durationS: song.durationS ?? 0,
    });
    db.update(schema.songs)
      .set({
        // With the words they belong to: the song's lyrics may be rewritten later.
        lyricTimings: JSON.stringify({ ...timings, lyrics }),
        lrc: timingsToLrc(timings),
      })
      .where(eq(schema.songs.id, song.id))
      .run();
    db.update(schema.jobs)
      .set({
        status: "succeeded",
        progress: 1,
        result: JSON.stringify({ songId: song.id, source: timings.source }),
        songId: song.id,
        finishedAt: Date.now(),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();
  }
}

/**
 * Why there are fewer songs than were asked for. Every song that was not saved
 * is counted once: it arrived and was lost, its request had no usable answer, or
 * it was never asked for.
 */
export function explainShortfall(
  status: EngineTaskStatus,
  run: { hosted: HostedEngineId; asked: number; saved: number; lost: number; timedOut: boolean },
): string {
  const { hosted, asked, saved, lost, timedOut } = run;
  const { name, company } = HOSTED_ENGINES[hosted];
  const failed = status.state === "failed" && !status.stopped;
  const ended = status.state === "succeeded" || status.state === "failed";
  const unanswered = status.unanswered === true || !ended;
  const slow = `${name} took too long, so Wavesmith stopped waiting. ${company} may still charge for the request.`;
  const failure = failed ? (status.error ?? `${name} did not send a song.`) : timedOut && unanswered ? slow : null;
  const left = asked - saved - lost - (failure || unanswered ? 1 : 0);

  if (lost === 0 && !failure) {
    return timedOut ? "This forge took too long, so no more songs were asked for." : (status.error ?? `${name} did not send a song.`);
  }
  if (lost === 0) {
    if (saved === 0) return failure!;
    return `Song ${saved + 1} failed${left > 0 ? ", and no more were asked for" : ""}: ${failure}`;
  }
  const parts = [
    `${lost} ${lost === 1 ? "song" : "songs"} arrived but could not be saved. Check the free disk space. ${company} may still charge for ${lost === 1 ? "it" : "them"}.`,
  ];
  if (failure) parts.push(`One more failed: ${failure}`);
  else if (unanswered) parts.push(`One more was still being made when Wavesmith stopped it, and ${company} may still charge for that one.`);
  if (left > 0) parts.push(`${left} ${left === 1 ? "was" : "were"} not asked for.`);
  return parts.join(" ");
}

/** What a hosted job has saved so far. The start of its `result`. */
interface SavedTakes {
  songIds: string[];
  variationGroupId: string;
  requested: number;
}

function readSaved(result: string | null): SavedTakes | null {
  try {
    const value = JSON.parse(result ?? "null") as Partial<SavedTakes> | null;
    return Array.isArray(value?.songIds) && typeof value.requested === "number" ? (value as SavedTakes) : null;
  } catch {
    return null;
  }
}

/** The hosted service a job was queued for, or null for work on this computer. */
export function hostedEngineOfJob(job: { type: string; payload: string }): HostedEngineId | null {
  if (job.type !== "generate") return null;
  try {
    const { musicEngine } = JSON.parse(job.payload) as GenerateJobPayload;
    return isHostedEngineId(musicEngine) ? musicEngine : null;
  } catch {
    return null;
  }
}

/** Everything that must not reach a hosted service, refused before anything is sent. */
function refuseForHosted(payload: GenerateJobPayload, hosted: HostedEngineId): void {
  if (payload.edit) {
    throw new Error(
      needsLocalEngine(payload.edit.kind === "extend" ? "Making a song longer" : "Changing a section", hosted),
    );
  }
  if ((payload.musicEngine ?? "local") !== hosted) {
    throw new Error(
      `The music engine was changed to ${HOSTED_ENGINES[hosted].name} while this song was waiting, so nothing was sent there. Forge it again if you want that.`,
    );
  }
}

/** Take i uses seed+i: one user seed reproduces the whole variation set. */
export function expandSeeds(seed: number | undefined, count: number): number[] {
  if (seed !== undefined && Number.isFinite(seed)) {
    return Array.from({ length: count }, (_, i) => (seed + i) >>> 0);
  }
  return Array.from({ length: count }, () => crypto.randomInt(0, 0xffffffff));
}

/** Title for a section edit or extend, kept short enough for the library card. */
export function deriveEditTitle(
  parentTitle: string,
  edit: NonNullable<GenerateJobPayload["edit"]>,
): string {
  const suffix = edit.kind === "extend" ? "extended" : (edit.sectionLabel?.trim() || "section");
  const base = `${parentTitle} · ${suffix}`;
  return base.length > 80 ? `${base.slice(0, 77)}...` : base;
}

/** Title from the user's prompt: first ~7 words, capitalized. Editable later (M4). */
export function deriveTitle(prompt: string, index: number, total: number): string {
  const words = prompt.trim().split(/\s+/).slice(0, 7).join(" ");
  const base = words.charAt(0).toUpperCase() + words.slice(1);
  const trimmed = base.length > 60 ? `${base.slice(0, 57)}...` : base;
  return total > 1 ? `${trimmed} (take ${index + 1})` : trimmed;
}

/** Cheap tag extraction: comma-separated fragments of the prompt become tags. */
export function deriveTags(prompt: string): string[] {
  return prompt
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length > 1 && t.length <= 32)
    .slice(0, 6);
}

/** Deterministic art seed (spec §9.4): hash of id+title+tags. */
export function artSeedFor(id: string, title: string, tags: string): string {
  return crypto.createHash("sha1").update(`${id}${title}${tags}`).digest("hex").slice(0, 16);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const globalForQueue = globalThis as unknown as { __wavesmithQueue?: Queue };

/** The app-wide queue singleton (HMR-safe). Lazy: first API hit constructs it,
 *  which also runs boot recovery. */
export function getQueue(): Queue {
  if (!globalForQueue.__wavesmithQueue) {
    globalForQueue.__wavesmithQueue = new Queue();
  }
  return globalForQueue.__wavesmithQueue;
}
