/**
 * lib/engine/lyria.ts — Google Lyria through the Gemini API, with the person's
 * own key.
 *
 * Written from Google's published guide and not run against a live account.
 * docs/PROVIDERS.md lists the pages and the date.
 *
 * Lyria has no field for length, tempo or key: the guide says to ask in words,
 * and to put lyrics in the prompt under "Lyrics:". The answer is JSON with the
 * file in base64. No format is asked for, because the default MP3 is about a
 * seventh of the WAV, and the whole answer has to fit in memory.
 */
import { plainText } from "@/lib/grok/plan";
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

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";
/**
 * Wavesmith's own limit. The guide states none. It says the default is a
 * 192 kbps MP3, and five minutes of that is about 10 MB in base64.
 */
const MAX_ANSWER_BYTES = 24 * 1024 * 1024;
/** As much as the lyrics box holds. */
const MAX_LYRICS_CHARS = 10_000;
/** The longest song Google describes. */
const MAX_SECONDS = 300;

function lengthInWords(seconds: number): string {
  const s = Math.min(MAX_SECONDS, Math.round(seconds));
  return s % 60 === 0 ? `${s / 60}-minute` : `${s}-second`;
}

/** The guide writes [Verse]; Wavesmith writes [verse]. */
function capitalTags(lyrics: string): string {
  return lyrics.replace(/^[ \t]*\[([a-z])/gm, (_, first: string) => `[${first.toUpperCase()}`);
}

/** The prompt for one take. */
export function lyriaInput(req: GenerateRequest): string {
  const parts = [[req.prompt.trim(), ...wordsForSettings(req)].join(", ")];
  if (req.durationS) parts.unshift(`Create a ${lengthInWords(req.durationS)} song.`);
  if (wantsInstrumental(req)) parts.push("Instrumental only, no vocals.");
  const lyrics = ownLyrics(req);
  if (lyrics) parts.push(`Lyrics:\n${capitalTags(lyrics)}`);
  return parts.join("\n\n");
}

const REFUSALS = new Set([
  "prohibited_content",
  "recitation",
  "safety",
  "blocklist",
  "content_blocked",
  "language",
  "spii",
]);

export function lyriaErrorKind(status: number, body: Record<string, unknown>): HostedErrorKind {
  const { code } = asRecord(body.error);
  return status < 500 && typeof code === "string" && REFUSALS.has(code) ? "refused" : kindOfStatus(status);
}

/** The first file and all the text in an answer. Null when there is no file. */
export function readLyriaAnswer(body: Record<string, unknown>): { audio: string; text: string } | null {
  let audio: string | null = null;
  const text: string[] = [];
  for (const step of Array.isArray(body.steps) ? body.steps.map(asRecord) : []) {
    if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const block of step.content.map(asRecord)) {
      if (block.type === "audio" && typeof block.data === "string") audio ??= block.data;
      if (block.type === "text" && typeof block.text === "string") text.push(block.text);
    }
  }
  return audio === null ? null : { audio, text: text.join("\n\n") };
}

/** Google returns "lyrics and structure". Only text with a section tag is taken for lyrics. */
export function lyricsFromAnswer(raw: string): string | null {
  if (raw.length > MAX_LYRICS_CHARS) return null;
  const text = plainText(raw).trim();
  return /^[ \t]*\[(?:intro|verse|pre-chorus|chorus|hook|bridge|outro)\b/im.test(text) ? text : null;
}

export class LyriaEngine extends HostedEngine {
  constructor() {
    super("lyria");
  }

  protected async render(req: GenerateRequest, key: string, signal: AbortSignal): Promise<HostedAudio> {
    const reply = await post(
      ENDPOINT,
      { "Api-Revision": API_REVISION, "x-goog-api-key": key },
      // Without store:false Google keeps the request and the song for later turns.
      { model: HOSTED_ENGINES.lyria.model, input: lyriaInput(req), store: false },
      MAX_ANSWER_BYTES,
      signal,
    );
    const body = parseJson(reply.body);
    if (reply.status !== 200) throw new HostedEngineError(lyriaErrorKind(reply.status, body));
    const answer = readLyriaAnswer(body);
    const finished = body.status === undefined || body.status === "completed";
    if (!answer || !finished) throw new HostedEngineError("not-audio");
    return {
      bytes: Buffer.from(answer.audio, "base64"),
      lyrics: wantsInstrumental(req) ? null : lyricsFromAnswer(answer.text),
    };
  }
}
