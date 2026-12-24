/**
 * lib/engine/lyria.ts — optional hosted music engine: Google Lyria, through
 * the Gemini API with the person's own key (paid tier).
 *
 * Built from Google's published music-generation guide (docs/PROVIDERS.md):
 *   POST https://generativelanguage.googleapis.com/v1beta/interactions
 *   headers  x-goog-api-key, Api-Revision: 2026-05-20
 *   body     { model, input, response_format: { type: "audio", mime_type } }
 *   answer   steps[].content[] — an "audio" block (base64) and "text" blocks
 *            carrying the song plan and lyrics
 *
 * Lyria has no length, tempo or key fields: the guide says to ask in words,
 * and to give your own lyrics inside the prompt with [Verse]/[Chorus] tags.
 * Blocked requests come back as HTTP 400 with a short code.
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

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";

/** "[verse]" → "[Verse]" — the capitalised form Google's guide uses. */
function titleCaseTags(lyrics: string): string {
  return lyrics.replace(/^\[([a-z])([^\]]*)\]\s*$/gim, (_m, first: string, rest: string) => `[${first.toUpperCase()}${rest}]`);
}

function spokenLength(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)}-second`;
  const minutes = Math.round((seconds / 60) * 2) / 2;
  return `${minutes}-minute`;
}

/** The prompt for one take. Exported for tests. */
export function lyriaInput(req: GenerateRequest): string {
  const parts: string[] = [];
  const length = req.durationS ? `Create a ${spokenLength(req.durationS)} song. ` : "";
  parts.push(`${length}${req.prompt.trim()}`);
  if (wantsInstrumental(req)) {
    parts.push("Instrumental only — no vocals.");
  } else {
    const lyrics = userLyrics(req);
    if (lyrics) parts.push(`Lyrics:\n${titleCaseTags(lyrics)}`);
  }
  return parts.join("\n\n");
}

const BLOCK_REASONS: Record<string, string> = {
  prohibited_content: "it falls under Google's prohibited-content rules",
  recitation: "it is too close to existing lyrics or an existing song",
  safety: "it tripped Google's safety rules",
  blocklist: "it contains wording Google does not accept",
  content_blocked: "Google blocked it under its content rules",
};

/** Turn an error answer into a sentence for the person. Exported for tests. */
export function lyriaProblem(status: number, body: unknown): string {
  const code = dig(body, "error", "code");
  const message = dig(body, "error", "message");
  if (typeof code === "string" && BLOCK_REASONS[code]) {
    return `Google Lyria would not make this song: ${BLOCK_REASONS[code]}. Try describing the style rather than naming an artist, and use your own lyrics.`;
  }
  if (status === 401 || status === 403) return "Google did not accept the Gemini API key, or the key is not on a paid tier (Lyria requires one).";
  if (status === 429) return "Google says a rate or spending limit was reached. Try again shortly.";
  const text = typeof message === "string" ? message : "";
  return `Google Lyria returned an error (${status})${text ? `: ${text.slice(0, 300)}` : "."}`;
}

/** Find the audio and any lyric text in an Interactions answer. Exported for tests. */
export function readLyriaAnswer(body: unknown): { audioBase64: string | null; mime: string | null; text: string | null } {
  let audioBase64: string | null = null;
  let mime: string | null = null;
  const texts: string[] = [];
  const steps = dig(body, "steps");
  for (const step of Array.isArray(steps) ? steps : []) {
    if (dig(step, "type") !== "model_output") continue;
    const content = dig(step, "content");
    for (const block of Array.isArray(content) ? content : []) {
      const type = dig(block, "type");
      if (type === "audio" && typeof dig(block, "data") === "string" && !audioBase64) {
        audioBase64 = dig(block, "data") as string;
        const m = dig(block, "mime_type");
        mime = typeof m === "string" ? m : null;
      } else if (type === "text" && typeof dig(block, "text") === "string") {
        texts.push(dig(block, "text") as string);
      }
    }
  }
  return { audioBase64, mime, text: texts.length ? texts.join("\n\n").trim() : null };
}

export class LyriaEngine extends CloudEngine {
  protected readonly provider = "lyria" as const;
  protected readonly label = "Google Lyria";

  constructor(protected readonly model: string) {
    super();
  }

  protected apiKey(): string | null {
    return getSecret("gemini");
  }

  protected async render(req: GenerateRequest, signal: AbortSignal): Promise<CloudTake> {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Api-Revision": API_REVISION,
        "x-goog-api-key": this.apiKey() ?? "",
      },
      body: JSON.stringify({
        model: this.model,
        input: lyriaInput(req),
        // WAV keeps the library's "download WAV" honest (no re-encoded MP3).
        response_format: { type: "audio", mime_type: "audio/wav" },
      }),
      signal,
    });
    const body = await readJsonSafe(res);
    if (!res.ok) throw new CloudEngineError(lyriaProblem(res.status, body));
    const answer = readLyriaAnswer(body);
    if (!answer.audioBase64) {
      throw new CloudEngineError("Google Lyria answered without any audio. Nothing was saved — try again.");
    }
    const ext = answer.mime?.includes("mpeg") || answer.mime?.includes("mp3") ? "mp3" : "wav";
    return {
      bytes: Buffer.from(answer.audioBase64, "base64"),
      ext,
      // Lyria's text blocks hold its song plan and lyrics; kept only when the
      // person did not supply their own, and never for instrumentals.
      lyrics: wantsInstrumental(req) || userLyrics(req) ? null : answer.text,
    };
  }
}
