/**
 * lib/engine/elevenlabs.ts — optional hosted music engine: ElevenLabs Music.
 *
 * Built from ElevenLabs' published API reference (docs/PROVIDERS.md):
 *   POST https://api.elevenlabs.io/v1/music   (header xi-api-key)
 *   → the audio file itself in the response body (mp3 by default)
 *
 * Two request shapes, as the API requires:
 *   - no lyrics from the person → { prompt, music_length_ms?, force_instrumental }
 *   - the person's own lyrics   → { composition_plan: { chunks: [...] } }
 *     where every chunk carries its section text, a length and style words.
 *     `prompt` and `composition_plan` cannot be combined, and neither can
 *     `prompt` and `seed`, so the seed is never sent.
 *
 * ElevenLabs rejects requests that name artists or songs with a "bad_prompt"
 * answer that includes suggested wording; that suggestion is passed on to the
 * person rather than applied silently — it is their song.
 */
import { getSecret } from "@/lib/settings/secrets";
import {
  CloudEngine,
  CloudEngineError,
  dig,
  readJsonSafe,
  userLyrics,
  wantsInstrumental,
  type CloudTake,
} from "./cloud";
import type { GenerateRequest } from "./types";

// Limits from the API reference.
const SONG_MS = { min: 3_000, max: 600_000 };
const CHUNK_MS = { min: 3_000, max: 120_000 };
const CHUNK_LINES = 30;
const LINE_CHARS = 200;
/** Our own rule of thumb for a chunk's length when the person set no song
 *  length: sung lines need room. Not a provider figure — adjust freely. */
const MS_PER_LINE = 4_000;

export interface PlanChunk {
  text: string;
  duration_ms: number;
  positive_styles: string[];
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/** "dreamy synth-pop, night drive, female vocals" → style words. */
export function stylesFromPrompt(prompt: string): string[] {
  const parts = prompt
    .split(/[,;\n]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.slice(0, 120));
  return parts.length ? parts.slice(0, 12) : [prompt.trim().slice(0, 120)];
}

/**
 * Split tagged lyrics into the API's chunks. A section tag line ("[verse]")
 * starts a chunk and is kept as its first line, which is where the API expects
 * the section name; sections longer than the API's 30 lines are continued in a
 * following chunk. Exported for tests.
 */
export function lyricsToChunks(lyrics: string, prompt: string, totalS: number | undefined): PlanChunk[] {
  const sections: string[][] = [];
  for (const raw of lyrics.split("\n")) {
    const line = raw.trim().slice(0, LINE_CHARS);
    if (!line) continue;
    const isTag = /^\[[^\]]{1,100}\]$/.test(line);
    const current = sections.at(-1);
    if (isTag || !current || current.length >= CHUNK_LINES) sections.push([line]);
    else current.push(line);
  }
  if (sections.length === 0) return [];

  const styles = stylesFromPrompt(prompt);
  const sungLines = (s: string[]) => Math.max(1, s.filter((l) => !/^\[.*\]$/.test(l)).length);
  const totalLines = sections.reduce((sum, s) => sum + sungLines(s), 0);
  return sections.map((section) => {
    const share = sungLines(section) / totalLines;
    const wanted = totalS ? totalS * 1000 * share : sungLines(section) * MS_PER_LINE;
    return {
      text: section.join("\n"),
      duration_ms: clamp(wanted, CHUNK_MS.min, CHUNK_MS.max),
      positive_styles: styles,
    };
  });
}

/** The JSON body for one take. Exported for tests. */
export function elevenLabsBody(req: GenerateRequest, model: string): Record<string, unknown> {
  const lyrics = userLyrics(req);
  if (lyrics) {
    const chunks = lyricsToChunks(lyrics, req.prompt, req.durationS);
    if (chunks.length) return { model_id: model, composition_plan: { chunks } };
  }
  return {
    model_id: model,
    prompt: req.prompt,
    force_instrumental: wantsInstrumental(req),
    ...(req.durationS ? { music_length_ms: clamp(req.durationS * 1000, SONG_MS.min, SONG_MS.max) } : {}),
  };
}

/** Turn an error answer into a sentence for the person. Exported for tests. */
export function elevenLabsProblem(status: number, body: unknown): string {
  const detail = dig(body, "detail");
  const code = dig(detail, "status") ?? dig(detail, "code");
  const message = dig(detail, "message");
  if (code === "bad_prompt" || code === "bad_composition_plan") {
    const suggestion = dig(detail, "data", "prompt_suggestion");
    return typeof suggestion === "string" && suggestion.trim()
      ? `ElevenLabs would not accept this request under its content rules (it does not allow artist or song names, or existing lyrics). It suggests: "${suggestion.trim().slice(0, 400)}"`
      : "ElevenLabs would not accept this request under its content rules.";
  }
  if (status === 401 || status === 403) return "ElevenLabs did not accept the API key, or your plan does not include the Music API.";
  if (status === 402) return "ElevenLabs says the account has no credits left.";
  if (status === 429) return "ElevenLabs says a rate limit was reached. Try again shortly.";
  const text = typeof message === "string" ? message : typeof detail === "string" ? detail : "";
  return `ElevenLabs returned an error (${status})${text ? `: ${text.slice(0, 300)}` : "."}`;
}

export class ElevenLabsEngine extends CloudEngine {
  protected readonly provider = "elevenlabs" as const;
  protected readonly label = "ElevenLabs";

  constructor(protected readonly model: string) {
    super();
  }

  protected apiKey(): string | null {
    return getSecret("elevenlabs");
  }

  protected async render(req: GenerateRequest, signal: AbortSignal): Promise<CloudTake> {
    const res = await fetch("https://api.elevenlabs.io/v1/music", {
      method: "POST",
      headers: { "Content-Type": "application/json", "xi-api-key": this.apiKey() ?? "" },
      body: JSON.stringify(elevenLabsBody(req, this.model)),
      signal,
    });
    if (!res.ok) throw new CloudEngineError(elevenLabsProblem(res.status, await readJsonSafe(res)));
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) throw new CloudEngineError("ElevenLabs returned an empty file. Try again.");
    // Default output_format ("auto") is MP3 for every current model.
    return { bytes, ext: "mp3", lyrics: null };
  }
}
