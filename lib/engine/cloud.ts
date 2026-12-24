/**
 * lib/engine/cloud.ts — shared machinery for optional hosted music engines.
 *
 * A hosted engine answers one request with one finished audio file. The app's
 * queue, however, speaks the local engine's language: submit a job, poll its
 * progress, then download each take (lib/engine/types.ts). CloudEngine bridges
 * the two so the queue, library and player need no special cases:
 *
 *   generate()      → starts the takes in the background, returns a task id
 *   getTask()       → reports "take 2 of 3…" from memory
 *   downloadAudio() → moves a finished file from the holding folder into the
 *                     song's folder
 *
 * Takes are rendered one after another — each is a separate paid request, and
 * a failure part-way stops the rest so nobody pays for takes they won't get.
 *
 * Subclasses supply only render(): one request in, audio bytes out.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { probeDurationS } from "@/lib/audio/ffmpeg";
import { env } from "@/lib/env";
import type { MusicProviderId } from "@/lib/providers/catalog";
import {
  EngineLmUnavailableError,
  type EngineClient,
  type EngineHealth,
  type EngineTake,
  type EngineTaskStatus,
  type EnhanceResult,
  type GenerateRequest,
} from "./types";

export interface CloudTake {
  bytes: Buffer;
  ext: "mp3" | "wav";
  /** Lyrics the service wrote or sang, when it reports them. */
  lyrics: string | null;
}

/** A failure whose message is already written for the person using the app. */
export class CloudEngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudEngineError";
  }
}

interface CloudTask {
  status: EngineTaskStatus;
}

const FILE_PREFIX = "wavesmith-hold:";

/** True when the request is for an instrumental (queue sends "[inst]"). */
export function wantsInstrumental(req: GenerateRequest): boolean {
  const lyrics = req.lyrics.trim().toLowerCase();
  return lyrics === "[inst]" || lyrics === "[instrumental]";
}

/** The person's own lyrics, or "" when the service should write them. */
export function userLyrics(req: GenerateRequest): string {
  return wantsInstrumental(req) ? "" : req.lyrics.trim();
}

export abstract class CloudEngine implements EngineClient {
  protected abstract readonly provider: MusicProviderId;
  /** Shown in messages, e.g. "ElevenLabs". */
  protected abstract readonly label: string;
  /** Model name recorded on each song. */
  protected abstract readonly model: string;
  protected abstract apiKey(): string | null;
  /** One paid request → one finished audio file. */
  protected abstract render(req: GenerateRequest, signal: AbortSignal): Promise<CloudTake>;

  private tasks = new Map<string, CloudTask>();

  private holdDir(): string {
    return path.join(env.dataDir, "tmp", "cloud-takes");
  }

  async health(): Promise<EngineHealth> {
    const ready = Boolean(this.apiKey());
    return {
      state: ready ? "ready" : "offline",
      modelsInitialized: ready,
      // No planning model to borrow: Enhance stays a local-engine feature.
      llmInitialized: false,
      loadedModel: this.model,
      loadedLmModel: null,
      provider: this.provider,
      problem: ready ? null : `Add your ${this.label} API key in Settings to make music with ${this.label}.`,
    };
  }

  async warmUp(): Promise<void> {
    // Nothing to load — the service is always warm.
  }

  async generate(req: GenerateRequest): Promise<{ taskId: string }> {
    if (!this.apiKey()) {
      throw new CloudEngineError(`Add your ${this.label} API key in Settings to make music with ${this.label}.`);
    }
    const taskId = `cloud-${crypto.randomUUID()}`;
    const total = Math.max(1, Math.min(4, req.batchSize));
    const task: CloudTask = {
      status: {
        state: "running",
        progress: 0,
        stage: `Asking ${this.label} for take 1 of ${total}…`,
        takes: [],
        error: null,
      },
    };
    this.tasks.set(taskId, task);
    // Not awaited: the queue polls getTask(). run() never rejects.
    void this.run(taskId, task, req, total);
    return { taskId };
  }

  private async run(taskId: string, task: CloudTask, req: GenerateRequest, total: number): Promise<void> {
    const takes: EngineTake[] = [];
    try {
      fs.mkdirSync(this.holdDir(), { recursive: true });
      for (let i = 0; i < total; i++) {
        task.status = {
          ...task.status,
          progress: i / total,
          stage: `Asking ${this.label} for take ${i + 1} of ${total}…`,
        };
        // Hosted services advise generous limits for full songs (Google: 300 s).
        const take = await this.render(req, AbortSignal.timeout(420_000));
        const file = path.join(this.holdDir(), `${taskId}-${i}.${take.ext}`);
        fs.writeFileSync(file, take.bytes);
        takes.push({
          fileUrl: `${FILE_PREFIX}${path.basename(file)}`,
          fileExt: take.ext,
          finalPrompt: req.prompt,
          finalLyrics: take.lyrics ?? (userLyrics(req) || null),
          bpm: null,
          durationS: await probeDurationS(file),
          keyScale: null,
          timeSignature: null,
          seed: null,
          ditModel: `${this.provider}:${this.model}`,
          lmModel: null,
        });
      }
      task.status = { state: "succeeded", progress: 1, stage: "Done", takes, error: null };
    } catch (err) {
      // Takes already paid for are discarded with the job: variations are one
      // all-or-nothing forge (lib/queue), and half a set would be confusing.
      for (const t of takes) this.discard(t.fileUrl);
      const timedOut = err instanceof DOMException && err.name === "TimeoutError";
      task.status = {
        state: "failed",
        progress: task.status.progress,
        stage: "failed",
        takes: [],
        error: timedOut
          ? `${this.label} took too long to answer. Nothing was saved — try again.`
          : err instanceof CloudEngineError
            ? err.message
            : `Could not reach ${this.label}. Check your connection and try again.`,
      };
    }
  }

  async getTask(taskId: string): Promise<EngineTaskStatus> {
    const task = this.tasks.get(taskId);
    if (!task) {
      return {
        state: "failed",
        progress: 0,
        stage: "failed",
        takes: [],
        error: "This job was interrupted by an app restart — please forge again.",
      };
    }
    if (task.status.state === "succeeded" || task.status.state === "failed") this.tasks.delete(taskId);
    return task.status;
  }

  /** Resolve a holding-folder reference, refusing anything outside the folder. */
  private heldPath(fileUrl: string): string {
    if (!fileUrl.startsWith(FILE_PREFIX)) throw new Error("Unknown audio reference");
    const name = path.basename(fileUrl.slice(FILE_PREFIX.length));
    return path.join(this.holdDir(), name);
  }

  private discard(fileUrl: string): void {
    try {
      fs.rmSync(this.heldPath(fileUrl), { force: true });
    } catch {
      /* best effort */
    }
  }

  async downloadAudio(fileUrl: string, destPath: string): Promise<void> {
    const src = this.heldPath(fileUrl);
    fs.copyFileSync(src, destPath);
    fs.rmSync(src, { force: true });
  }

  async enhance(): Promise<EnhanceResult> {
    throw new EngineLmUnavailableError(`Enhance needs the music engine on this computer; ${this.label} has no planning step.`);
  }
}

/** Read a JSON error body without trusting its shape. */
export async function readJsonSafe(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text.slice(0, 300);
  }
}

/** Walk an unknown value by keys; undefined when the path is not there. */
export function dig(value: unknown, ...keys: string[]): unknown {
  let cursor: unknown = value;
  for (const key of keys) {
    if (!cursor || typeof cursor !== "object") return undefined;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return cursor;
}
