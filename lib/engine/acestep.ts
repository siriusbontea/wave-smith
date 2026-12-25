/**
 * lib/engine/acestep.ts — AceStepClient: the real adapter onto ACE-Step 1.5's
 * REST API, written strictly against the M0-verified contract (docs/ENGINE_NOTES.md).
 *
 * Contract details encoded here (all M0-verified, see ENGINE_NOTES §3):
 *  - Envelope: {data, code, error, timestamp, extra}; some endpoints return
 *    HTTP 200 with body code 500 — both layers are checked.
 *  - /release_task: explicit per-take seeds (use_random_seed:false), wav master
 *    format, batch_size client-clamped; default would be 2 takes if omitted.
 *  - /query_result: `result` is a JSON-ENCODED STRING of an array; status int
 *    0=queued|running, 1=succeeded, 2=failed; two result shapes exist (rich
 *    disk-cache vs slim store-fallback) — all rich fields are optional here.
 *  - Failures normally carry NO error text — we synthesize a message and attach
 *    the last progress_text as a hint.
 *  - /v1/init MUST pass init_llm + lm_model_path or a later lazy init silently
 *    loads the 0.6B LM. Which model that is: lib/engine/planning-model.ts.
 *  - /format_input: 503 ⇒ LM disabled; envelope code 500 ⇒ LM generation failed.
 */
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "@/lib/env";
import { engineBooting, noteEngineAnswered } from "@/lib/engine/booting";
import { isErrorNamed } from "@/lib/error-name";
import { patientFetch } from "@/lib/engine/patient-fetch";
import { assertLoopbackBaseUrl } from "@/lib/phone/loopback";
import {
  type EngineClient,
  type EngineHealth,
  type EngineTake,
  type EngineTaskStatus,
  type EnhanceRequest,
  type EnhanceResult,
  type GenerateRequest,
  ENGINE_LOAD_TOO_SLOW,
  EngineLmUnavailableError,
  EngineOfflineError,
  stripLmArtifacts,
} from "./types";

/** ENGINE_LOAD_TOO_SLOW names this time. */
const LOAD_MODELS_MS = 15 * 60_000;

/** Engine response envelope (ENGINE_NOTES §3). */
interface Envelope<T> {
  data: T | null;
  code: number;
  error: string | null;
}

/** Parsed element of the /query_result `result` array. Rich fields optional:
 *  the store-fallback shape omits them (ENGINE_NOTES §3). */
interface ResultElement {
  file?: string;
  status?: number;
  progress?: number;
  stage?: string;
  prompt?: string;
  lyrics?: string;
  seed_value?: string;
  lm_model?: string;
  dit_model?: string;
  metas?: {
    bpm?: number | string | null;
    duration?: number | string | null;
    keyscale?: string | null;
    timesignature?: string | null;
  };
}

/**
 * The planning models an engine sees in its own folder, or null without an answer.
 * The address is /v1/model_inventory: another route of the engine sits in front of
 * the shorter one its docs name, and lists no planning models (ENGINE_NOTES §3).
 */
export async function listEnginePlanningModels(
  baseUrl = env.ENGINE_URL,
): Promise<{ names: string[]; loaded: string | null } | null> {
  assertLoopbackBaseUrl(baseUrl, "ENGINE_URL");
  try {
    const res = await fetch(`${baseUrl}/v1/model_inventory`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    if (!res.ok) return null;
    const { data } = (await res.json()) as { data?: { lm_models?: unknown; loaded_lm_model?: unknown } };
    const isName = (value: unknown): value is string => typeof value === "string" && /^[\w.-]{1,100}$/.test(value);
    const listed: unknown[] = Array.isArray(data?.lm_models) ? data.lm_models.slice(0, 100) : [];
    return {
      names: listed.map((m) => (m as { name?: unknown } | null)?.name).filter(isName),
      loaded: isName(data?.loaded_lm_model) ? data.loaded_lm_model : null,
    };
  } catch {
    return null;
  }
}

export class AceStepClient implements EngineClient {
  constructor(
    private readonly baseUrl: string = env.ENGINE_URL,
    /** The planning model to load, asked before each load: Settings can change it. */
    private readonly planningModel: () => string | Promise<string> = () => env.ENGINE_INIT_LM_MODEL,
  ) {
    assertLoopbackBaseUrl(this.baseUrl, "ENGINE_URL");
  }

  /** fetch wrapper: distinguishes offline (throw) from HTTP-level failures. */
  private async request<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number },
    send?: (url: string, signal: AbortSignal) => Promise<Response>,
  ): Promise<Envelope<T>> {
    const { timeoutMs = 10_000, ...rest } = init ?? {};
    const signal = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = send
        ? await send(`${this.baseUrl}${path}`, signal)
        : await fetch(`${this.baseUrl}${path}`, { ...rest, signal, cache: "no-store" });
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") {
        if (path === "/v1/init") throw new Error(ENGINE_LOAD_TOO_SLOW);
        throw new EngineOfflineError(`Engine timed out on ${path}`);
      }
      throw new EngineOfflineError(`Engine unreachable on ${path}`);
    }
    if (res.status === 503 && (path === "/format_input" || path === "/v1/create_sample")) {
      // Only the LM plan endpoints use 503 for "LM not initialized"
      // (ENGINE_NOTES §3) — a 503 elsewhere is a generic server error.
      throw new EngineLmUnavailableError();
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Engine HTTP ${res.status} on ${path}: ${detail.slice(0, 300)}`);
    }
    return (await res.json()) as Envelope<T>;
  }

  async health(): Promise<EngineHealth> {
    try {
      const body = await this.request<{
        models_initialized?: boolean;
        llm_initialized?: boolean;
        loaded_model?: string | null;
        loaded_lm_model?: string | null;
      }>("/health", { timeoutMs: 3000 });
      noteEngineAnswered();
      const data = body.data ?? {};
      const modelsInitialized = data.models_initialized === true;
      return {
        state: modelsInitialized ? "ready" : "starting",
        modelsInitialized,
        llmInitialized: data.llm_initialized === true,
        loadedModel: data.loaded_model ?? null,
        loadedLmModel: data.loaded_lm_model ?? null,
      };
    } catch (err) {
      if (isErrorNamed(err, "EngineOfflineError")) {
        // A timeout (TCP connected, no response) is the engine's lazy-init
        // event-loop hang — report "starting", not "offline" (ENGINE_NOTES §2).
        const hanging = err.message.includes("timed out");
        const booting = !hanging && engineBooting(this.baseUrl);
        return {
          state: hanging || booting ? "starting" : "offline",
          ...(booting ? { booting } : {}),
          modelsInitialized: false,
          llmInitialized: false,
          loadedModel: null,
          loadedLmModel: null,
        };
      }
      throw err;
    }
  }

  /** Answers when the models are loaded: about 45 s from a fast disk, more than 5 minutes from a slow one. */
  private loadModels(what: Record<string, unknown>): Promise<Envelope<unknown>> {
    return this.request<unknown>("/v1/init", { timeoutMs: LOAD_MODELS_MS }, (url, signal) =>
      patientFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(what), signal }),
    );
  }

  async warmUp(): Promise<void> {
    // Runs in the engine's thread executor — /health stays responsive.
    const body = await this.loadModels({ init_llm: true, lm_model_path: await this.planningModel() });
    if (body.code !== 200) {
      throw new Error(`Engine warm-up failed: ${body.error ?? `code ${body.code}`}`);
    }
  }

  async useDitModel(model: string): Promise<void> {
    // Slot 1 is the only resident DiT. Switching replaces turbo with base (or
    // the reverse) instead of keeping both loaded — see ENGINE_NOTES.
    const body = await this.loadModels({ model, slot: 1, init_llm: true, lm_model_path: await this.planningModel() });
    if (body.code !== 200) {
      throw new Error(`Could not load ${model}: ${body.error ?? `code ${body.code}`}`);
    }
  }

  async generate(req: GenerateRequest): Promise<{ taskId: string }> {
    if (req.taskType === "repaint") return this.generateRepaint(req);
    if (req.taskType === "complete") return this.generateComplete(req);
    const batchSize = Math.max(1, Math.min(4, req.batchSize));
    const payload: Record<string, unknown> = {
      prompt: req.prompt,
      lyrics: req.lyrics,
      batch_size: batchSize,
      // Simple Mode: the LM writes lyrics/caption/metas from the description.
      // Without this, a vocal forge with empty lyrics renders an INSTRUMENTAL
      // (engine: is_instrumental("") — ENGINE_NOTES §3). The LM's plan
      // replaces request metas wholesale (duration included), so a requested
      // duration goes in as a textual hint — best effort, live-verified.
      ...(req.simpleMode
        ? {
            sample_mode: true,
            sample_query: req.durationS
              ? `${req.prompt} (target length: about ${Math.round(req.durationS)} seconds)`
              : req.prompt,
          }
        : {}),
      // Reproducibility requires explicit seeds (ENGINE_NOTES §3).
      use_random_seed: false,
      seed: req.seeds.slice(0, batchSize).join(","),
      // wav = 16-bit PCM 48 kHz master (M0-verified); mp3 derived via our ffmpeg.
      audio_format: "wav",
      ...(req.lockVocalLanguage ? { use_cot_language: false } : {}),
      vocal_language: req.vocalLanguage ?? (req.lyrics.trim() ? "unknown" : "en"),
    };
    if (req.durationS !== undefined) {
      // DiT-only path has no upper clamp server-side — clamp here (ENGINE_NOTES §3).
      payload.audio_duration = Math.max(10, Math.min(600, req.durationS));
    }
    if (req.bpm !== undefined) payload.bpm = req.bpm;
    if (req.keyScale !== undefined) payload.key_scale = req.keyScale;
    if (req.timeSignature !== undefined) payload.time_signature = req.timeSignature;

    const body = await this.request<{ task_id?: string }>("/release_task", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 30_000,
    });
    const taskId = body.data?.task_id;
    if (!taskId) {
      throw new Error(`Engine accepted the task but returned no task_id (code ${body.code})`);
    }
    return { taskId };
  }

  /**
   * Section edit / extend. Turbo accepts task_type=repaint with an uploaded
   * src_audio (ENGINE_NOTES). Multipart so the file doesn't have to already
   * live in the engine's temp dir. use_cot_caption is off — the existing
   * caption should not be rewritten out from under the kept audio.
   */
  private async generateRepaint(req: GenerateRequest): Promise<{ taskId: string }> {
    if (!req.srcAudioPath) throw new Error("Repaint needs the original audio file");
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(req.srcAudioPath);
    } catch {
      throw new Error("Original audio is missing on disk — can't edit this song");
    }
    const ext = req.srcAudioPath.toLowerCase().endsWith(".mp3") ? ".mp3" : ".wav";
    const form = new FormData();
    form.append("src_audio", new Blob([new Uint8Array(bytes)]), `source${ext}`);
    form.append("task_type", "repaint");
    form.append("chunk_mask_mode", "explicit");
    form.append("prompt", req.prompt);
    form.append("lyrics", req.lyrics);
    form.append("batch_size", "1");
    form.append("use_random_seed", "false");
    form.append("seed", String(req.seeds[0] ?? 0));
    form.append("audio_format", "wav");
    form.append("use_cot_caption", "false");
    form.append("repaint_strength", String(req.repaintStrength ?? 0.75));
    form.append("audio_cover_strength", "1");
    if (req.repaintingStart !== undefined) form.append("repainting_start", String(req.repaintingStart));
    if (req.repaintingEnd !== undefined) form.append("repainting_end", String(req.repaintingEnd));
    if (req.durationS !== undefined) {
      form.append("audio_duration", String(Math.max(10, Math.min(600, req.durationS))));
    }
    form.append("vocal_language", req.vocalLanguage ?? (req.lyrics.trim() ? "unknown" : "en"));
    if (req.lockVocalLanguage) form.append("use_cot_language", "false");
    if (req.bpm !== undefined) form.append("bpm", String(req.bpm));
    if (req.keyScale) form.append("key_scale", req.keyScale);
    if (req.timeSignature) form.append("time_signature", req.timeSignature);

    const body = await this.request<{ task_id?: string }>("/release_task", {
      method: "POST",
      body: form,
      timeoutMs: 60_000,
    });
    const taskId = body.data?.task_id;
    if (!taskId) {
      throw new Error(`Engine accepted the edit but returned no task_id (code ${body.code})`);
    }
    return { taskId };
  }

  /**
   * True continuation. task_type=complete is base-only. v0.1.8 sizes the
   * waveform to the uploaded file, so the caller pads a silent tail first.
   * thinking stays off so the LM does not replace that audio with fresh codes.
   */
  private async generateComplete(req: GenerateRequest): Promise<{ taskId: string }> {
    if (!req.srcAudioPath) throw new Error("Extend needs the original audio file");
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(req.srcAudioPath);
    } catch {
      throw new Error("Original audio is missing on disk — can't extend this song");
    }
    const ext = req.srcAudioPath.toLowerCase().endsWith(".mp3") ? ".mp3" : ".wav";
    const form = new FormData();
    form.append("src_audio", new Blob([new Uint8Array(bytes)]), `source${ext}`);
    form.append("task_type", "complete");
    form.append("model", req.ditModel ?? "acestep-v15-base");
    form.append("instruction", "Complete the input track:");
    form.append("prompt", req.prompt);
    form.append("lyrics", req.lyrics);
    form.append("batch_size", "1");
    form.append("use_random_seed", "false");
    form.append("seed", String(req.seeds[0] ?? 0));
    form.append("audio_format", "wav");
    form.append("thinking", "false");
    form.append("use_cot_caption", "false");
    form.append("use_cot_metas", "false");
    form.append("inference_steps", String(req.inferenceSteps ?? 50));
    form.append("guidance_scale", String(req.guidanceScale ?? 7));
    form.append("audio_cover_strength", "1");
    if (req.durationS !== undefined) {
      form.append("audio_duration", String(Math.max(10, Math.min(600, req.durationS))));
    }
    form.append("vocal_language", req.vocalLanguage ?? (req.lyrics.trim() ? "unknown" : "en"));
    if (req.lockVocalLanguage) form.append("use_cot_language", "false");
    if (req.bpm !== undefined) form.append("bpm", String(req.bpm));
    if (req.keyScale) form.append("key_scale", req.keyScale);
    if (req.timeSignature) form.append("time_signature", req.timeSignature);

    const body = await this.request<{ task_id?: string }>("/release_task", {
      method: "POST",
      body: form,
      timeoutMs: 60_000,
    });
    const taskId = body.data?.task_id;
    if (!taskId) {
      throw new Error(`Engine accepted the extend but returned no task_id (code ${body.code})`);
    }
    return { taskId };
  }

  async getTask(taskId: string): Promise<EngineTaskStatus> {
    const body = await this.request<
      Array<{ task_id: string; status: number; result: string; progress_text?: string }>
    >("/query_result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task_id_list: [taskId] }),
      timeoutMs: 10_000,
    });
    const item = body.data?.[0];
    if (!item) throw new Error("Engine returned no status for task");

    let elements: ResultElement[] = [];
    try {
      const parsed: unknown = JSON.parse(item.result || "[]");
      if (Array.isArray(parsed)) elements = parsed as ResultElement[];
    } catch {
      elements = [];
    }
    const first = elements[0];

    // status int mapping: 0=queued|running, 1=succeeded, 2=failed (ENGINE_NOTES §4).
    if (item.status === 1) {
      const withFiles = elements.filter((el) => el.file);
      if (withFiles.length === 0) {
        // Engine-side audio save failures still report status 1 with file:""
        // elements — a "success" with nothing to download is a failure here.
        return {
          state: "failed",
          progress: 1,
          stage: "failed",
          takes: [],
          error: "Engine reported success but returned no audio files — try forging again.",
        };
      }
      return {
        state: "succeeded",
        progress: 1,
        stage: "succeeded",
        takes: withFiles.map((el, i) => this.toTake(el, i)),
        error: null,
      };
    }
    if (item.status === 2) {
      // The store-fallback shape can carry a real traceback in result[0].error;
      // the normal (cache) path carries nothing — synthesize a message and
      // attach the global progress_text as a hint (ENGINE_NOTES §3).
      const storeError = (first as { error?: string } | undefined)?.error?.trim();
      const hint = item.progress_text?.trim();
      return {
        state: "failed",
        progress: first?.progress ?? 0,
        stage: first?.stage ?? "failed",
        takes: [],
        error: storeError
          ? `Engine generation failed: ${storeError.split("\n").at(-1)?.slice(0, 400)}`
          : hint
            ? `Engine generation failed (last engine output: ${hint.slice(0, 400)})`
            : "Engine generation failed",
      };
    }
    // status 0: queued or running — running once any progress exists. NOTE:
    // unknown/expired task ids also report status 0 with an empty result; the
    // caller (queue) owns the poll timeout that catches that case.
    const progress = first?.progress ?? 0;
    return {
      state: progress > 0 ? "running" : "queued",
      progress,
      stage: first?.stage ?? null,
      takes: [],
      error: null,
    };
  }

  private toTake(el: ResultElement, index: number): EngineTake {
    const metas = el.metas ?? {};
    const num = (v: number | string | null | undefined): number | null => {
      if (v === null || v === undefined || v === "N/A") return null;
      const n = typeof v === "number" ? v : parseFloat(v);
      return Number.isFinite(n) ? n : null;
    };
    const str = (v: string | null | undefined): string | null =>
      v && v !== "N/A" ? v : null;
    // file is "/v1/audio?path=<urlencoded absolute path>" — ext from the path.
    let fileExt = "wav";
    try {
      const encoded = (el.file ?? "").split("path=")[1] ?? "";
      const m = decodeURIComponent(encoded).match(/\.(\w+)$/);
      if (m?.[1]) fileExt = m[1].toLowerCase();
    } catch {
      /* keep default */
    }
    // seed_value is the comma-joined list for the WHOLE batch on every
    // element — pick this take's own entry by position.
    const seedList = (el.seed_value ?? "").split(",").map((s) => s.trim());
    const seed = str(seedList[index] ?? seedList[0]);
    // LM-written text can carry token artifacts (observed live in Simple
    // Mode generation results, not just plan endpoints) — strip everywhere.
    const cleanStr = (v: string | null): string | null =>
      v === null ? null : stripLmArtifacts(v);
    return {
      fileUrl: el.file ?? "",
      fileExt,
      finalPrompt: cleanStr(str(el.prompt)),
      finalLyrics: cleanStr(str(el.lyrics)),
      bpm: num(metas.bpm),
      durationS: num(metas.duration),
      keyScale: str(metas.keyscale),
      timeSignature: str(metas.timesignature),
      seed,
      ditModel: str(el.dit_model),
      lmModel: str(el.lm_model),
    };
  }

  async downloadAudio(fileUrl: string, destPath: string): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${fileUrl}`, {
        signal: AbortSignal.timeout(120_000),
        cache: "no-store",
      });
    } catch {
      throw new EngineOfflineError("Engine unreachable while downloading audio");
    }
    if (!res.ok || !res.body) {
      throw new Error(`Audio download failed: HTTP ${res.status}`);
    }
    // pipeline() (NOT pipe+finished) — it propagates source-stream errors to
    // the awaiter and destroys both streams; pipe() would turn a mid-stream
    // error (timeout, engine restart) into an uncaught 'error' event that
    // kills the whole server process. Reviewed + empirically verified.
    const tmpPath = `${destPath}.part`;
    const out = fs.createWriteStream(tmpPath);
    try {
      await pipeline(
        Readable.fromWeb(res.body as import("node:stream/web").ReadableStream),
        out,
      );
      fs.renameSync(tmpPath, destPath); // atomic: no half-written takes at the final path
    } catch (err) {
      fs.rmSync(tmpPath, { force: true });
      if (err instanceof Error && err.name === "TimeoutError") {
        throw new EngineOfflineError("Engine timed out while streaming audio");
      }
      throw err;
    }
  }

  /**
   * /format_input on a cold engine loads the launcher's default planning model.
   * When another one is to be used, load that first (ENGINE_NOTES §2a).
   */
  private async loadChosenPlanningModel(): Promise<void> {
    let model: string | null = null;
    let reason: unknown;
    try {
      model = await this.planningModel();
    } catch (err) {
      reason = err;
    }
    if (model === env.ENGINE_INIT_LM_MODEL) return;
    const health = await this.health();
    if (health.state === "offline" || health.llmInitialized) return;
    if (model === null) throw reason;
    // It did not answer in time, so it may be about to load the default.
    if (health.loadedModel === null) throw new EngineLmUnavailableError();
    await this.warmUp();
  }

  async enhance(req: EnhanceRequest): Promise<EnhanceResult> {
    await this.loadChosenPlanningModel();
    const paramObj: Record<string, unknown> = {};
    if (req.durationS !== undefined) paramObj.duration = req.durationS;
    if (req.bpm !== undefined) paramObj.bpm = req.bpm;
    if (req.keyScale !== undefined) paramObj.key = req.keyScale;
    if (req.timeSignature !== undefined) paramObj.time_signature = req.timeSignature;
    if (req.vocalLanguage !== undefined) paramObj.language = req.vocalLanguage;

    const body = await this.request<{
      caption?: string;
      lyrics?: string;
      bpm?: number | null;
      key_scale?: string;
      time_signature?: string;
      duration?: number | null;
      vocal_language?: string;
    }>("/format_input", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: req.prompt, lyrics: req.lyrics, param_obj: paramObj }),
      timeoutMs: 120_000,
    });
    // LM generation failures come back HTTP 200 with envelope code 500 (ENGINE_NOTES §3).
    if (body.code !== 200 || !body.data) {
      throw new Error(`Enhance failed: ${body.error ?? `engine code ${body.code}`}`);
    }
    const d = body.data;
    return {
      caption: stripLmArtifacts(d.caption ?? ""),
      lyrics: stripLmArtifacts(d.lyrics ?? ""),
      bpm: d.bpm ?? null,
      keyScale: d.key_scale ?? "",
      timeSignature: d.time_signature ?? "",
      durationS: d.duration ?? null,
      vocalLanguage: d.vocal_language ?? "unknown",
    };
  }
}
