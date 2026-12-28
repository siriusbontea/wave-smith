/**
 * lib/client/api.ts — typed fetch helpers + response shapes for client
 * components. These types mirror the route handlers' JSON exactly; routes are
 * the source of truth (covered by tests/routes.test.ts).
 */

import type { MusicEngineSummary } from "@/lib/engine/hosted-catalog";
import type { ShortDisk } from "@/lib/setup/memory-room";

export interface JobView {
  id: string;
  type: "generate" | "stems" | "midi" | "align";
  /** Forge, Stems, MIDI, Section, or Extend. */
  label?: string;
  editKind?: "repaint" | "extend" | null;
  status: "queued" | "running" | "succeeded" | "failed";
  progress: number | null;
  stage: string | null;
  error: string | null;
  /** Stop does something now: it waits, models load for it, or a hosted engine makes it. */
  canStop?: boolean;
  /** Set at enqueue for stems/midi jobs; set on success for generate jobs. */
  songId: string | null;
  /** Present for midi jobs while queued/running (from job payload). */
  midiSource?: "master" | "vocals" | "drums" | "bass" | "other" | null;
  result:
    | {
        songIds: string[];
        variationGroupId: string;
        parentSongId?: string;
        editKind?: "repaint" | "extend";
        demoUnchanged?: boolean;
        /** Demo edits: nothing changed. Hosted engines: fewer songs than asked for, and why. */
        message?: string;
        /** Songs are fine, but another planning model than the wanted one was loaded. */
        note?: string;
      }
    | { stemIds: string[]; songId: string }
    | { midiId: string; songId: string; source: string }
    | { songId: string; source: "aligned" | "mock" }
    | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface HealthView {
  /** The build that answers. Not told to a phone. */
  build?: string | null;
  app: string;
  db: string;
  mockEngine: boolean;
  engine: {
    state: "offline" | "starting" | "ready";
    modelsInitialized: boolean;
    llmInitialized: boolean;
    loadedModel: string | null;
    loadedLmModel: string | null;
    /** Its program was started and is not up yet. */
    booting?: boolean;
    /** Its files are in the engine folder. It can also run from somewhere else. */
    installed?: boolean;
  };
  /** Which engine makes new songs. */
  musicEngine?: MusicEngineSummary;
  lyrics: { available: boolean; model: string };
  connection?: {
    mode: "local" | "grok" | "grok-subscription" | "service";
    lyricsPolicy: "standard" | "unrestricted";
    grokConfigured: boolean;
    grokKeySource: "env" | "file" | "none";
    /** The service "Another service (your own key)" would use. */
    service?: { id: string | null; name: string | null; configured: boolean };
  };
  extend?: {
    model: string;
    ready: boolean;
    hint: string;
  };
  /** The startup disk may be too full for a song made here. A paired phone gets no figures. */
  shortDisk?: ShortDisk | null;
  /** The line that runs the installer again. Null on a paired phone. */
  setupCommand?: string | null;
  phone?: { enabled: boolean; listening?: boolean };
  /** What the mark on Settings is about, and whether an update is under way. A paired phone only gets the second. */
  update?: { mark: "newer" | "unfinished" | null; running: boolean } | null;
}

export interface EnhanceView {
  caption: string;
  lyrics: string;
  bpm: number | null;
  keyScale: string;
  timeSignature: string;
  durationS: number | null;
  vocalLanguage: string;
}

/** Song DTO returned by /api/songs — mirrors lib/songs/queries.SongDTO. */
export interface SongView {
  id: string;
  title: string;
  prompt: string;
  lyrics: string | null;
  tags: string[];
  bpm: number | null;
  keyScale: string | null;
  timeSignature: string | null;
  durationS: number | null;
  seed: string | null;
  model: string;
  variationGroupId: string;
  audioPath: string;
  lrc: string | null;
  qualityScore: number | null;
  artSeed: string;
  favorite: boolean;
  createdAt: number;
  parentSongId?: string | null;
  editKind?: "repaint" | "extend" | null;
  lyricTimings?: {
    source: "aligned" | "mock";
    lines: Array<{
      text: string;
      startS: number;
      endS: number;
      words: Array<{ text: string; startS: number; endS: number }>;
      estimated?: true;
    }>;
    lyrics?: string;
  } | null;
  stems?: StemView[];
  midi?: MidiView[];
}

export interface MidiView {
  id: string;
  source: "master" | "vocals" | "drums" | "bass" | "other";
  path: string;
  createdAt: number;
}

export interface StemView {
  id: string;
  stemName: "vocals" | "drums" | "bass" | "other";
  path: string;
  createdAt: number;
}

export interface SongPatch {
  title?: string;
  lyrics?: string | null;
  tags?: string[];
  bpm?: number | null;
  keyScale?: string | null;
  timeSignature?: "2" | "3" | "4" | "6" | null;
  favorite?: boolean;
}

/** The hosted engine that makes new songs, or null for the one on this computer. */
export function hostedEngine(health: HealthView | undefined): { name: string; company: string } | null {
  const engine = health?.musicEngine;
  return engine?.name && engine.company ? { name: engine.name, company: engine.company } : null;
}

/** TanStack Query cancels in-flight polls; treat as benign, not a user error. */
export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** State-changing calls set a header a foreign page cannot add. */
export function withWavesmithHeaders(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    headers.set("x-wavesmith-request", "1");
  }
  return { ...init, headers };
}

/** Map a dead connection to a sentence a kid can use. */
async function request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, withWavesmithHeaders(init));
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new Error("Couldn't reach Wavesmith. Is it still running?");
  }
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as
    | (T & { error?: string; issues?: Array<{ path: Array<string | number>; message: string }> })
    | null;
  if (!res.ok) {
    // Surface the first zod issue so validation failures are actionable
    // ("bpm: expected number to be <=300", not just "Invalid request").
    const issue = body?.issues?.[0];
    const detail = issue ? `${issue.path.join(".")}: ${issue.message}` : body?.error;
    if (res.status === 404) {
      throw new Error(
        detail ??
          "Couldn't find that part of Wavesmith. It may not be running properly. On the computer, type wavesmith stop, then wavesmith start. Then reload this page.",
      );
    }
    throw new Error(detail ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export async function fetchJobs(signal?: AbortSignal): Promise<JobView[]> {
  const res = await request("/api/jobs", { cache: "no-store", signal });
  return (await jsonOrThrow<{ jobs: JobView[] }>(res)).jobs;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthView> {
  const res = await request("/api/health", { cache: "no-store", signal });
  return jsonOrThrow<HealthView>(res);
}

export interface ForgeParams {
  prompt: string;
  lyrics?: string;
  instrumental?: boolean;
  durationS?: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: "2" | "3" | "4" | "6";
  variations?: number;
  seed?: number;
  vocalLanguage?: string;
  idempotencyKey?: string;
  /** Settings' test generation. Refused when a company would charge for it. */
  test?: boolean;
}

export async function stopJob(id: string): Promise<void> {
  const res = await request(`/api/jobs/${id}/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  await jsonOrThrow<{ stopping: string }>(res);
}

export async function forge(params: ForgeParams): Promise<{ jobId: string; merged: boolean }> {
  const res = await request("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return jsonOrThrow<{ jobId: string; merged: boolean }>(res);
}

export interface LyricsResult {
  lyrics: string;
  source: "grok" | "grok-subscription" | "service" | "local";
  /** Its name, when source is "service". */
  service?: string;
  notice: string | null;
  plan: {
    lyrics: string;
    sections: string[];
    bpm: number | null;
    keyScale: string | null;
    timeSignature: "2" | "3" | "4" | "6" | null;
    styleTags: string[];
    structure: string;
  } | null;
}

export async function generateLyrics(
  params: {
    prompt: string;
    tags?: string[];
    explicit?: boolean;
    language?: string;
    structureHints?: string;
  },
  signal?: AbortSignal,
): Promise<LyricsResult> {
  const res = await request("/api/lyrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal,
  });
  return jsonOrThrow<LyricsResult>(res);
}

/** What both small writing jobs answer beside their text (app/api/assist). */
interface Assisted {
  source: LyricsResult["source"];
  notice: string | null;
}

async function assist<T>(body: Record<string, unknown>, signal: AbortSignal): Promise<T & Assisted> {
  const res = await request("/api/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const answer = await jsonOrThrow<T & Assisted>(res);
  // A request cut off in the middle of the answer reads as no answer.
  signal.throwIfAborted();
  return answer;
}

export function improveDescription(idea: string, instrumental: boolean, signal: AbortSignal) {
  return assist<{ description: string }>({ task: "describe", idea: idea.trim().slice(0, 2000), instrumental }, signal);
}

export function suggestTitles(song: { prompt: string; lyrics: string }, signal: AbortSignal) {
  return assist<{ titles: string[] }>(
    { task: "titles", prompt: song.prompt.slice(0, 2000), lyrics: song.lyrics.slice(0, 10_000) },
    signal,
  );
}

export async function alignLyrics(
  songId: string,
  vocalLanguage: string,
  idempotencyKey?: string,
): Promise<{ jobId: string; merged: boolean }> {
  const res = await request(`/api/songs/${songId}/align`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vocalLanguage, idempotencyKey }),
  });
  return jsonOrThrow<{ jobId: string; merged: boolean }>(res);
}

export async function editSong(
  songId: string,
  body: {
    action: "repaint" | "extend";
    lyrics: string;
    startS?: number;
    endS?: number;
    extendS?: number;
    sectionLabel?: string;
    vocalLanguage?: string;
    idempotencyKey?: string;
  },
): Promise<{ jobId: string; merged: boolean }> {
  const res = await request(`/api/songs/${songId}/edit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return jsonOrThrow<{ jobId: string; merged: boolean }>(res);
}

export async function enhance(params: {
  prompt: string;
  lyrics?: string;
  durationS?: number;
  bpm?: number;
  keyScale?: string;
  timeSignature?: "2" | "3" | "4" | "6";
}): Promise<EnhanceView> {
  const res = await request("/api/enhance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return jsonOrThrow<EnhanceView>(res);
}

export async function fetchSongs(signal?: AbortSignal): Promise<SongView[]> {
  const res = await request("/api/songs", { cache: "no-store", signal });
  return (await jsonOrThrow<{ songs: SongView[] }>(res)).songs;
}

export async function fetchSong(id: string, signal?: AbortSignal): Promise<SongView> {
  const res = await request(`/api/songs/${id}`, { cache: "no-store", signal });
  return jsonOrThrow<SongView>(res);
}

export async function patchSong(id: string, patch: SongPatch): Promise<SongView> {
  const res = await request(`/api/songs/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return jsonOrThrow<SongView>(res);
}

export async function deleteSong(id: string): Promise<void> {
  const res = await request(`/api/songs/${id}`, { method: "DELETE" });
  await jsonOrThrow<{ deleted: string }>(res);
}

export async function importLibrary(json: unknown): Promise<{ imported: number; missingAudio: number }> {
  const res = await request("/api/library/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(json),
  });
  return jsonOrThrow<{ imported: number; missingAudio: number }>(res);
}

export async function forgeStems(
  songId: string,
  idempotencyKey?: string,
): Promise<{ jobId: string; merged: boolean }> {
  const res = await request(`/api/songs/${songId}/stems`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idempotencyKey }),
  });
  return jsonOrThrow<{ jobId: string; merged: boolean }>(res);
}

export async function forgeMidi(
  songId: string,
  source: "master" | "vocals" | "drums" | "bass" | "other",
  idempotencyKey?: string,
): Promise<{ jobId: string; merged: boolean }> {
  const res = await request(`/api/songs/${songId}/midi`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, idempotencyKey }),
  });
  return jsonOrThrow<{ jobId: string; merged: boolean }>(res);
}
