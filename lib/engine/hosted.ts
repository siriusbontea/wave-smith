/**
 * lib/engine/hosted.ts — what the hosted music engines share.
 *
 * A hosted service answers one request with one finished file. The queue speaks
 * the local engine's language (submit, poll, download), so this class sits in
 * between: generate() starts the takes in the background, getTask() reports from
 * memory, downloadAudio() copies a finished file into the song's folder.
 *
 * Every request can cost the person money, and every answer comes from someone
 * else's computer. So:
 *  - takes are asked for one after another, and the first failure stops the rest.
 *    Takes that had finished are kept: they are whole, and probably paid for;
 *  - stop() and a change of engine in Settings end the asking;
 *  - nothing is ever retried, and no other engine is tried;
 *  - release() hangs up when the queue stops waiting;
 *  - redirects are not followed, answers are read up to a limit, and bytes count
 *    as audio only when they start like audio and ffprobe can read them;
 *  - an error is a kind with Wavesmith's own sentence. The service's text is
 *    never shown or logged: it can repeat part of the key.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { probeDurationSeconds } from "@/lib/audio/ffmpeg";
import { env } from "@/lib/env";
import { normalizeVocalLanguage, VOCAL_LANGUAGE_LABELS } from "@/lib/lyrics/language";
import { KEY_PATTERN, readServiceKey } from "@/lib/providers/keys";
import { HOSTED_ENGINES, hostedSongModel, needsLocalEngine, type HostedEngineId } from "./hosted-catalog";
import type {
  EngineClient,
  EngineHealth,
  EngineTake,
  EngineTaskStatus,
  EnhanceResult,
  GenerateRequest,
} from "./types";

/** Google advises 300 s for a full song. Node's own fetch gives up waiting at the same point. */
export const REQUEST_TIMEOUT_MS = 300_000;

export type HostedErrorKind =
  | "offline"
  | "timeout"
  | "redirect"
  | "too-big"
  | "not-audio"
  | "key"
  | "key-missing"
  | "key-shape"
  | "forbidden"
  | "payment"
  | "limit"
  | "not-found"
  | "bad-request"
  | "refused"
  | "server"
  | "no-ffmpeg"
  | "storage"
  | "too-many-sections";

export class HostedEngineError extends Error {
  constructor(readonly kind: HostedErrorKind) {
    super(`Hosted engine: ${kind}`);
    this.name = "HostedEngineError";
  }
}

export function missingKey(id: HostedEngineId): string {
  const { name, keyLabel } = HOSTED_ENGINES[id];
  return `${name} is selected, but there is no ${keyLabel}. Add one in Settings on the computer, or set Music engine back to "This computer".`;
}

/** What happened, for the person. */
export function explainHostedError(err: unknown, id: HostedEngineId): string {
  const { name, company, keyLabel } = HOSTED_ENGINES[id];
  const maybeCharged = `${company} may still charge for the request.`;
  switch (err instanceof HostedEngineError ? err.kind : "server") {
    case "offline":
      return `The connection to ${name} failed. Check the internet connection. If the request had already arrived, ${maybeCharged}`;
    case "timeout":
      return `${name} took too long to answer, so Wavesmith stopped waiting. ${maybeCharged}`;
    case "redirect":
      return `${name} tried to pass the request on to another address, so Wavesmith stopped.`;
    case "too-big":
      return `${name} sent far more than a song, so Wavesmith stopped reading. ${maybeCharged}`;
    case "not-audio":
      return `${name} answered, but not with a song Wavesmith can play. ${maybeCharged}`;
    case "key":
      return `${name} rejected the API key. Check the ${keyLabel} in Settings.`;
    case "key-missing":
      return missingKey(id);
    case "key-shape":
      return `The ${keyLabel} has a space or a character a key can't have. Enter it again in Settings. Nothing was sent.`;
    case "forbidden":
      return `${name} did not allow this request. The key or the account may not cover music.`;
    case "payment":
      return `${name} asks for payment. The account may need a paid plan or more credit.`;
    case "limit":
      return `${name} says a rate or spending limit was reached. Wavesmith did not try again. Wait a while, or check the account.`;
    case "not-found":
      return `${name} doesn't know the address or model Wavesmith asked for. It may have changed since this version of Wavesmith.`;
    case "bad-request":
      return `${name} didn't accept the request. The account may not be set up for music, or its API may have changed since this version of Wavesmith.`;
    case "refused":
      return `${name} declined this song under its own content rules. Describe the style instead of naming an artist or a song, and use your own words.`;
    case "server":
      return `${name} had a problem and didn't answer properly. ${maybeCharged}`;
    case "no-ffmpeg":
      return "Wavesmith needs ffmpeg to check and save the song, and it didn't run. Nothing was sent. Run wavesmith doctor for the fix.";
    case "storage":
      return `The song arrived, but it could not be written to the data folder. Check the free disk space. ${maybeCharged}`;
    case "too-many-sections":
      return `These lyrics have more sections than fit in a ten-minute ${name} song. Use fewer sections. Nothing was sent.`;
  }
}

/** Why a forge ended early on request. `sent`: how far the next take had got. */
export function explainStop(
  why: "stopped" | "switched",
  sent: "nothing" | "between" | "waiting",
  id: HostedEngineId,
): string {
  const { name, company } = HOSTED_ENGINES[id];
  const lead = why === "stopped" ? "This forge was stopped" : "The music engine was changed in Settings";
  if (sent === "nothing") return `${lead} before anything was sent to ${name}.`;
  if (sent === "between") return `${lead}, so no more songs were asked for.`;
  return `${lead} while ${name} was making a song. ${company} may still charge for that one.`;
}

export interface HostedAudio {
  bytes: Buffer;
  /** Words the service wrote, when it reports them. */
  lyrics: string | null;
}

interface HostedTask {
  status: EngineTaskStatus;
  /** Ends the request that is running. */
  hangUp: AbortController;
  /** Set once nothing more may be asked for. */
  ending: "stopped" | "switched" | null;
}

const FILE_PREFIX = "hosted:";

/** The queue sends "[inst]" for an instrumental. */
export function wantsInstrumental(req: GenerateRequest): boolean {
  return /^\s*\[(?:inst|instrumental)\]\s*$/i.test(req.lyrics);
}

/** The person's own lyrics, or "" when there are none. */
export function ownLyrics(req: GenerateRequest): string {
  return wantsInstrumental(req) ? "" : req.lyrics.trim();
}

/** Settings neither service has a field for. Both say to put them in words. */
export function wordsForSettings(req: GenerateRequest): string[] {
  const words: string[] = [];
  if (req.bpm) words.push(`${req.bpm} BPM`);
  if (req.keyScale) words.push(`in ${req.keyScale}`);
  if (req.timeSignature) words.push(`in ${req.timeSignature}/${req.timeSignature === "6" ? 8 : 4} time`);
  const language = wantsInstrumental(req) ? undefined : normalizeVocalLanguage(req.vocalLanguage);
  if (language && language !== "unknown") words.push(`vocals in ${VOCAL_LANGUAGE_LABELS[language]}`);
  return words;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** An error body, or {} when it is not JSON. */
export function parseJson(bytes: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    // Google wraps some errors in a list.
    return asRecord(Array.isArray(value) ? value[0] : value);
  } catch {
    return {};
  }
}

/** What both services mean by a status code. */
export function kindOfStatus(status: number): HostedErrorKind {
  if (status === 401) return "key";
  if (status === 402) return "payment";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 408 || status === 504) return "timeout";
  if (status === 429) return "limit";
  return status >= 400 && status < 500 ? "bad-request" : "server";
}

export interface HostedReply {
  status: number;
  contentType: string;
  body: Buffer;
}

async function readLimited(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw new HostedEngineError("too-big");
    }
    parts.push(value);
  }
}

/** No real error answer is near this. */
const MAX_ERROR_BYTES = 256 * 1024;

/** One POST. `maxBytes` limits a good answer. */
export async function post(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  maxBytes: number,
  signal: AbortSignal,
): Promise<HostedReply> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([timeout, signal]),
    });
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      void res.body?.cancel().catch(() => undefined);
      throw new HostedEngineError("redirect");
    }
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    // An oversized error page is still that error.
    const read = readLimited(res, res.ok ? maxBytes : MAX_ERROR_BYTES);
    return { status: res.status, contentType, body: res.ok ? await read : await read.catch(() => Buffer.alloc(0)) };
  } catch (err) {
    if (err instanceof HostedEngineError) throw err;
    // The original error is dropped on purpose: it can quote a header.
    const slow =
      timeout.aborted ||
      asRecord(err).name === "TimeoutError" ||
      /^UND_ERR_(?:HEADERS|BODY)_TIMEOUT$/.test(String(asRecord(asRecord(err).cause).code));
    throw new HostedEngineError(slow ? "timeout" : "offline");
  }
}

/** Judged by the bytes, not by what the service calls them. */
export function audioKind(bytes: Buffer): "mp3" | "wav" | null {
  if (bytes.length < 12) return null;
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WAVE") return "wav";
  if (bytes.toString("latin1", 0, 3) === "ID3") return "mp3";
  // An MPEG frame: eleven set bits, then the layer bits of layer III.
  return bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2 ? "mp3" : null;
}

const DEMO_CLIP = path.resolve("public/demo-clip.mp3");

export abstract class HostedEngine implements EngineClient {
  private tasks = new Map<string, HostedTask>();
  private readonly holdDir: string;

  constructor(protected readonly id: HostedEngineId) {
    this.holdDir = path.join(/*turbopackIgnore: true*/ env.dataDir, "tmp", `hosted-${id}`);
    // Left behind by a crash. No job can still be waiting for them.
    fs.rmSync(this.holdDir, { recursive: true, force: true });
  }

  /** One request, which may be charged, for one finished file. */
  protected abstract render(req: GenerateRequest, key: string, signal: AbortSignal): Promise<HostedAudio>;

  /** Refuses a request that cannot work, before anything is sent. */
  protected check?(req: GenerateRequest): void;

  async health(): Promise<EngineHealth> {
    const { keyId, model } = HOSTED_ENGINES[this.id];
    const ready = readServiceKey(keyId).key !== null;
    return {
      state: ready ? "ready" : "offline",
      modelsInitialized: ready,
      llmInitialized: false,
      loadedModel: model,
      loadedLmModel: null,
      problem: ready ? null : missingKey(this.id),
    };
  }

  async warmUp(): Promise<void> {
    // Nothing to load.
  }

  async useDitModel(): Promise<void> {
    throw new Error(needsLocalEngine("Loading a model", this.id));
  }

  async enhance(): Promise<EnhanceResult> {
    throw new Error(needsLocalEngine("Enhance", this.id));
  }

  taskBudgetMs(takes: number): number {
    return takes * REQUEST_TIMEOUT_MS + 60_000;
  }

  async generate(req: GenerateRequest): Promise<{ taskId: string }> {
    // The route and the queue refuse edits first. An edit must never be sent as a new song.
    if (req.srcAudioPath || (req.taskType && req.taskType !== "text2music")) {
      throw new Error(needsLocalEngine("Changing a finished song", this.id));
    }
    const taskId = crypto.randomUUID();
    const task: HostedTask = {
      status: { state: "running", progress: 0, stage: null, takes: [], error: null },
      hangUp: new AbortController(),
      ending: null,
    };
    this.tasks.set(taskId, task);
    // Not awaited: the queue polls. makeTakes never rejects.
    void this.makeTakes(taskId, task, req);
    return { taskId };
  }

  private async makeTakes(taskId: string, task: HostedTask, req: GenerateRequest): Promise<void> {
    const { name, keyId } = HOSTED_ENGINES[this.id];
    const total = Math.max(1, Math.min(4, req.batchSize));
    const takes: EngineTake[] = [];
    let waiting = false;
    const end = (status: Partial<EngineTaskStatus>) => {
      task.status = { ...task.status, stage: null, takes: [...takes], ...status };
    };
    try {
      this.check?.(req);
      // A song that cannot be checked would be paid for and thrown away.
      if ((await probeDurationSeconds(DEMO_CLIP, "mp3")) === null) throw new HostedEngineError("no-ffmpeg");
      for (let i = 0; i < total; i++) {
        if (task.ending) {
          end({ state: "failed", stopped: true, error: explainStop(task.ending, i === 0 ? "nothing" : "between", this.id) });
          return;
        }
        // Read for each take: a key that was removed meanwhile is not used again.
        const key = readServiceKey(keyId).key;
        if (!key) throw new HostedEngineError("key-missing");
        if (!KEY_PATTERN.test(key)) throw new HostedEngineError("key-shape");
        task.status = {
          ...task.status,
          progress: i / total,
          stage: total === 1 ? `Waiting for ${name}...` : `Waiting for ${name}: take ${i + 1} of ${total}...`,
          takes: [...takes],
        };
        waiting = true;
        const audio = await this.render(req, key, task.hangUp.signal);
        waiting = false;
        takes.push(await this.hold(`${taskId}-${i}`, audio, req));
      }
      end({ state: "succeeded", progress: 1 });
    } catch (err) {
      const hungUp =
        waiting && task.hangUp.signal.aborted && err instanceof HostedEngineError && err.kind === "offline";
      end(
        hungUp
          ? { state: "failed", stopped: true, unanswered: true, error: explainStop("stopped", "waiting", this.id) }
          : { state: "failed", error: explainHostedError(err, this.id) },
      );
    } finally {
      // The queue stopped waiting while the last file was being checked.
      if (!this.tasks.has(taskId)) this.deleteFiles(taskId);
    }
  }

  private async hold(name: string, { bytes, lyrics }: HostedAudio, req: GenerateRequest): Promise<EngineTake> {
    const kind = audioKind(bytes);
    if (!kind) throw new HostedEngineError("not-audio");
    const file = `${name}.${kind}`;
    const abs = path.join(/*turbopackIgnore: true*/ this.holdDir, file);
    try {
      await fs.promises.mkdir(this.holdDir, { recursive: true });
      await fs.promises.writeFile(abs, bytes);
    } catch {
      throw new HostedEngineError("storage");
    }
    // The length of the file, not the length that was asked for.
    const durationS = await probeDurationSeconds(abs, kind);
    if (durationS === null || durationS <= 0) throw new HostedEngineError("not-audio");
    return {
      fileUrl: `${FILE_PREFIX}${file}`,
      fileExt: kind,
      finalPrompt: req.prompt,
      finalLyrics: ownLyrics(req) || lyrics,
      // Asked for in words at most, so not known.
      bpm: null,
      keyScale: null,
      timeSignature: null,
      seed: null,
      durationS,
      ditModel: hostedSongModel(this.id),
      lmModel: null,
    };
  }

  async getTask(taskId: string): Promise<EngineTaskStatus> {
    const task = this.tasks.get(taskId);
    if (task) return task.status;
    return { state: "failed", progress: 0, stage: null, takes: [], error: "This job was interrupted. Forge again." };
  }

  async downloadAudio(fileUrl: string, destPath: string): Promise<void> {
    const name = fileUrl.startsWith(FILE_PREFIX) ? fileUrl.slice(FILE_PREFIX.length) : "";
    if (!/^[\w-]+\.(?:mp3|wav)$/.test(name)) throw new Error("Unknown audio file.");
    await fs.promises.copyFile(path.join(/*turbopackIgnore: true*/ this.holdDir, name), destPath);
  }

  stop(taskId: string): void {
    const task = this.tasks.get(taskId);
    if (!task) return;
    task.ending = "stopped";
    task.hangUp.abort();
  }

  /** Another engine was chosen: the take being made may finish, and no other is asked for. */
  stopAsking(): void {
    for (const task of this.tasks.values()) task.ending ??= "switched";
  }

  release(taskId: string): void {
    this.stop(taskId);
    this.tasks.delete(taskId);
    this.deleteFiles(taskId);
  }

  private deleteFiles(taskId: string): void {
    try {
      for (const file of fs.readdirSync(this.holdDir)) {
        if (file.startsWith(taskId)) fs.rmSync(path.join(/*turbopackIgnore: true*/ this.holdDir, file), { force: true });
      }
    } catch {
      // No folder yet: nothing was held.
    }
  }
}
