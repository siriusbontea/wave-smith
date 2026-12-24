/**
 * lib/engine/elevenlabs.ts — ElevenLabs Music, with the person's own key.
 *
 * Written from the published API reference and not run against a live account.
 * docs/PROVIDERS.md lists the pages and the date.
 *
 * POST /v1/music answers with the audio file. It takes one of two shapes:
 *  - no lyrics from the person: `prompt`, with an optional length;
 *  - the person's lyrics: a `composition_plan` with one chunk per section, each
 *    with its own length and style words.
 * `seed` cannot be combined with `prompt`, so a seed is never sent.
 */
import {
  asRecord,
  HostedEngine,
  HostedEngineError,
  kindOfStatus,
  ownLyrics,
  parseJson,
  post,
  wantsInstrumental,
  wordsForSettings,
  type HostedAudio,
  type HostedErrorKind,
} from "./hosted";
import { HOSTED_ENGINES } from "./hosted-catalog";
import type { GenerateRequest } from "./types";

const ENDPOINT = "https://api.elevenlabs.io/v1/music";
/**
 * Wavesmith's own limit. The API reference states none. It says the default
 * format for this model is mp3_48000_192, and ten minutes of that is about 15 MB.
 */
const MAX_AUDIO_BYTES = 40 * 1024 * 1024;

/** Limits from the API reference. */
const SONG_MS = { min: 3_000, max: 600_000 };
const CHUNK_MS = { min: 3_000, max: 120_000 };
const CHUNK_LINES = 30;
const LINE_CHARS = 200;
const TAG_LINE = /^\[[^[\]]{1,100}\]$/;

/** Wavesmith's own guess when no length is chosen. Every section must have one. */
const AUTO_MS_PER_LINE = 4_000;
const AUTO_MS_WITHOUT_WORDS = 8_000;

export interface PlanChunk {
  text: string;
  duration_ms: number;
  positive_styles: string[];
}

const clamp = (n: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, Math.floor(n)));

/** Breaks a line that is over the limit between words, so no word is lost. */
function fitLine(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  while (rest.length > LINE_CHARS) {
    const space = rest.lastIndexOf(" ", LINE_CHARS);
    let cut = space > 0 ? space : LINE_CHARS;
    // Not through the middle of an emoji or a rare character.
    if (space <= 0 && /[\uD800-\uDBFF]/.test(rest.charAt(cut - 1))) cut -= 1;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  return rest ? [...out, rest] : out;
}

/** A tag starts a section. A section over the line limit continues in the next one. */
function sectionsOf(lyrics: string): string[][] {
  const sections: string[][] = [];
  for (const line of lyrics.split(/\r?\n/).map((raw) => raw.trim()).filter(Boolean).flatMap(fitLine)) {
    const current = sections.at(-1);
    if (!current || TAG_LINE.test(line) || current.length >= CHUNK_LINES) sections.push([line]);
    else current.push(line);
  }
  return sections;
}

/** Shares `totalMs` by weight, inside each section's limits. */
function shareOut(weights: number[], totalMs: number): number[] {
  const parts = weights.map(() => 0);
  let open = weights.map((_, i) => i);
  let left = Math.max(totalMs, weights.length * CHUNK_MS.min);
  while (open.length > 0) {
    const sum = open.reduce((n, i) => n + weights[i]!, 0);
    const share = (i: number) => (left * weights[i]!) / sum;
    // Settle the sections that hit a limit, then share what is left again.
    // Minimums first, so the total is never exceeded.
    let fixed = open.filter((i) => share(i) < CHUNK_MS.min);
    if (fixed.length === 0) fixed = open.filter((i) => share(i) > CHUNK_MS.max);
    if (fixed.length === 0) fixed = open;
    const values = fixed.map((i) => clamp(share(i), CHUNK_MS));
    fixed.forEach((i, n) => {
      parts[i] = values[n]!;
      left -= values[n]!;
    });
    open = open.filter((i) => !fixed.includes(i));
  }
  return parts;
}

export function lyricsToChunks(lyrics: string, styles: string[], durationS?: number): PlanChunk[] {
  const sections = sectionsOf(lyrics);
  const weights = sections.map((lines) => {
    const sung = lines.filter((line) => !TAG_LINE.test(line)).length;
    return sung ? sung * AUTO_MS_PER_LINE : AUTO_MS_WITHOUT_WORDS;
  });
  const wanted = durationS ? durationS * 1000 : weights.reduce((sum, ms) => sum + ms, 0);
  const lengths = shareOut(weights, clamp(wanted, SONG_MS));
  return sections.map((lines, i) => ({
    text: lines.join("\n"),
    duration_ms: lengths[i]!,
    positive_styles: styles,
  }));
}

/** "dreamy synth-pop, night drive" is two styles. */
export function stylesFrom(prompt: string): string[] {
  const parts = prompt.split(/[,;\n]/).map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts : [prompt];
}

/** The JSON for one take. */
export function elevenLabsBody(req: GenerateRequest): Record<string, unknown> {
  const model_id = HOSTED_ENGINES.elevenlabs.model;
  const lyrics = ownLyrics(req);
  if (lyrics) {
    const styles = [...stylesFrom(req.prompt), ...wordsForSettings(req)];
    return { model_id, composition_plan: { chunks: lyricsToChunks(lyrics, styles, req.durationS) } };
  }
  return {
    model_id,
    prompt: [req.prompt, ...wordsForSettings(req)].join(", "),
    force_instrumental: wantsInstrumental(req),
    ...(req.durationS ? { music_length_ms: clamp(req.durationS * 1000, SONG_MS) } : {}),
  };
}

export function elevenLabsErrorKind(status: number, body: Record<string, unknown>): HostedErrorKind {
  const detail = asRecord(body.detail);
  const refused = [detail.status, detail.code].some((v) => v === "bad_prompt" || v === "bad_composition_plan");
  return status < 500 && refused ? "refused" : kindOfStatus(status);
}

export class ElevenLabsEngine extends HostedEngine {
  constructor() {
    super("elevenlabs");
  }

  protected override check(req: GenerateRequest): void {
    if (sectionsOf(ownLyrics(req)).length * CHUNK_MS.min > SONG_MS.max) {
      throw new HostedEngineError("too-many-sections");
    }
  }

  protected async render(req: GenerateRequest, key: string, signal: AbortSignal): Promise<HostedAudio> {
    const reply = await post(ENDPOINT, { "xi-api-key": key }, elevenLabsBody(req), MAX_AUDIO_BYTES, signal);
    if (reply.status !== 200) {
      throw new HostedEngineError(elevenLabsErrorKind(reply.status, parseJson(reply.body)));
    }
    return { bytes: reply.body, lyrics: null };
  }
}
