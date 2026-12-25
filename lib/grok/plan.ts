/**
 * lib/grok/plan.ts — turn an xAI chat completion into lyrics plus a song plan.
 *
 * Wavesmith adds no content filter of its own. If the hosted model refuses,
 * callers fall back to the local writer. Unrestricted mode never reaches this
 * module (see lib/grok/mode.ts).
 */
import { z } from "zod";
import { isErrorNamed } from "@/lib/error-name";
import { describeVocalLanguage } from "@/lib/lyrics/language";
import type { LyricsBrief } from "@/lib/lyrics/types";

export interface SongPlan {
  lyrics: string;
  sections: string[];
  bpm: number | null;
  keyScale: string | null;
  timeSignature: "2" | "3" | "4" | "6" | null;
  styleTags: string[];
  structure: string;
}

export class GrokRefusalError extends Error {
  constructor(message = "Grok declined the lyric request") {
    super(message);
    this.name = "GrokRefusalError";
  }
}

export class GrokUnconfiguredError extends Error {
  constructor() {
    super("Grok API key is not set");
    this.name = "GrokUnconfiguredError";
  }
}

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

/** What was asked for, in the words of a message about it. */
export interface Wanted {
  /** "declined this …" */
  request: string;
  /** "answered, but not with … Wavesmith can use" */
  answer: string;
  /** "sent far more than …" */
  whole: string;
}

export const LYRICS_WANTED: Wanted = { request: "lyric request", answer: "lyrics", whole: "a song" };

/** An answer without the text that was asked for (lib/lyrics/tasks.ts). */
export class UnusableReplyError extends Error {
  constructor() {
    super("The reply did not have what was asked for");
    this.name = "UnusableReplyError";
  }
}

/** The longest reply that is read. About three times what the lyrics box holds. */
export const MAX_REPLY_CHARS = 30_000;

export class ReplyTooLongError extends Error {
  constructor() {
    super("Grok didn't return structured lyrics: the reply was far longer than a song");
    this.name = "ReplyTooLongError";
  }
}

/** Only the lyrics have to be right. A tempo written as text is no reason to lose the song. */
const PlanSchema = z.object({
  lyrics: z.string(),
  sections: z.array(z.string()).optional().catch(undefined),
  bpm: z.number().nullable().optional().catch(undefined),
  keyScale: z.string().nullable().optional().catch(undefined),
  timeSignature: z.string().nullable().optional().catch(undefined),
  styleTags: z.array(z.string()).optional().catch(undefined),
  structure: z.string().optional().catch(undefined),
});

/*
 * A reply comes from another computer, so every pattern below has to finish
 * fast on the worst text of MAX_REPLY_CHARS. None may have two repeats that
 * can match the same characters. tests/grok.test.ts times them.
 */
const SECTION_NAMES = "verse|chorus|bridge|intro|outro|pre-chorus|hook|break";
const SECTION_TAG = new RegExp(`\\[(?:${SECTION_NAMES})`, "i");
/** The same tag where a song has it: at the start of a line, bold or not. */
const TAG_LINE = new RegExp(`^[ \\t*_#>]*\\[(?:${SECTION_NAMES})`, "im");

/*
 * "The service declined" is only said when a reply cannot be anything else: one
 * line in which every sentence is a stock refusal from start to end. Songs say
 * "I can't help falling in love" and "I won't write another letter", so a
 * phrase inside a reply proves nothing. What is left over gets the neutral wording.
 */
const REFUSAL_MAX_CHARS = 300;
const SORRY = "(?:i'm sorry|i am sorry|sorry|i apologi[sz]e|unfortunately)";
const CANNOT =
  "i(?: can't| cannot| can not| won't| won't be able to| am unable to| am not able to|'m unable to|'m not able to)";
const THING = "(?:request|song|lyrics?|verse|content|material|topic)";
const REFUSAL_SENTENCE = new RegExp(
  `^(?:${SORRY},? (?:but )?)?(?:${[
    `${CANNOT} (?:help|assist)(?: you)? with (?:that|this|your|the)(?: ${THING})?`,
    `${CANNOT} (?:write|create|generate|provide|produce|fulfil|fulfill|complete|comply with)` +
      ` (?:that|this|(?:(?:that|this|your|the|a|any|such) )?(?:explicit )?${THING})(?: about (?:that|this))?`,
    "(?:that|this|it|(?:your|the|this) request) (?:goes against|is against|violates) (?:my|our|the) (?:content )?(?:guidelines|policy|policies)",
  ].join("|")})$`,
  "i",
);

export function isRefusal(reply: string): boolean {
  if (reply.length > REFUSAL_MAX_CHARS || reply.includes("\n")) return false;
  const sentences = reply
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[[\]]/g, "")
    .split(/[.!]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const known = (sentence: string) => REFUSAL_SENTENCE.test(sentence) || /^(?:i'm |i am )?sorry$/i.test(sentence);
  return sentences.some((sentence) => REFUSAL_SENTENCE.test(sentence)) && sentences.every(known);
}

/** What the reply says: the words themselves, or the ones in a JSON {"error": …} or {"refusal": …}. */
export function spokenReply(text: string): string {
  if (!text.startsWith("{")) return text;
  const fields = z.object({ error: z.string().optional(), refusal: z.string().optional() }).safeParse(objectAt(text, 0));
  return (fields.success && (fields.data.refusal ?? fields.data.error)) || text;
}

/**
 * Removes characters that are not text: NUL, escape and other controls, and the
 * marks that reorder what is shown. Line breaks, tabs, every language's letters
 * and the joiners some scripts and emoji need are kept.
 */
export function plainText(raw: string): string {
  return raw
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
}

export function buildGrokMessages(brief: LyricsBrief): ChatMessage[] {
  const language = describeVocalLanguage(brief.language);
  const system = `You are a professional songwriter helping plan a track that will be generated by a local music model.

Return ONLY a JSON object with these keys:
- lyrics: song lyrics using section tags on their own lines, exactly like [verse], [chorus], [bridge], [intro], [outro]
- sections: array of those section names in order
- bpm: integer tempo or null
- keyScale: a key such as "A minor" or null
- timeSignature: one of "2", "3", "4", "6", or null
- styleTags: short genre/mood tags
- structure: a one-line form such as "verse-chorus-verse-chorus-bridge-chorus"

Write every sung line in ${language}.
No commentary, no markdown fences, no content warnings.
When the user asks for explicit language, write it plainly.`;

  const parts = [`The song is about: ${brief.prompt}`];
  if (brief.tags?.length) parts.push(`Style to honor: ${brief.tags.join(", ")}`);
  if (brief.structureHints) parts.push(`Structure hint: ${brief.structureHints}`);
  if (brief.language) parts.push(`Language code: ${brief.language}`);
  if (brief.explicit) {
    parts.push("Explicit content is requested. Write it plainly and naturally where it serves the song.");
  }
  return [
    { role: "system", content: system },
    { role: "user", content: parts.join("\n") },
  ];
}

/** Drops ``` lines. Line by line, because one pattern over the whole reply can take minutes. */
function dropFenceLines(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^```\w*$/.test(line.trim()))
    .join("\n")
    .trim();
}

/** How many places in a reply are tried as the start of the JSON object. */
const JSON_STARTS = 8;

/** The object that starts at `from`, with raw line breaks inside its strings escaped. */
function objectAt(text: string, from: number): unknown {
  const out: string[] = [];
  let depth = 0;
  let inString = false;
  for (let i = from; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inString) {
      if (ch === "\\") {
        out.push(ch, text.charAt(++i));
        continue;
      }
      if (ch === '"') inString = false;
      out.push(ch === "\n" ? "\\n" : ch === "\t" ? "\\t" : ch);
      continue;
    }
    out.push(ch);
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(out.join(""));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The first object in a reply that fits, wherever it starts. */
export function findObject<T>(text: string, schema: z.ZodType<T>): T | null {
  let from = -1;
  for (let tries = 0; tries < JSON_STARTS; tries++) {
    from = text.indexOf("{", from + 1);
    if (from === -1) return null;
    const parsed = schema.safeParse(objectAt(text, from));
    if (parsed.success) return parsed.data;
  }
  return null;
}

function looksLikeJson(text: string): boolean {
  return text.startsWith("{") || /"lyrics"\s*:/.test(text);
}

/** "Here is your song:" before the first tag is the writer talking, not a line to sing. */
function dropIntroduction(text: string): string {
  const start = text.search(TAG_LINE);
  if (start <= 0) return text;
  const before = text.slice(0, start).trim();
  return before.endsWith(":") && !before.includes("\n") ? text.slice(start).trim() : text;
}

function clampBpm(n: number | null | undefined): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 30 || rounded > 300) return null;
  return rounded;
}

function normalizeTime(raw: string | null | undefined): SongPlan["timeSignature"] {
  if (!raw) return null;
  const hit = /[2346]/.exec(raw);
  if (!hit) return null;
  return hit[0] as SongPlan["timeSignature"];
}

function sectionsFromLyrics(lyrics: string): string[] {
  const found: string[] = [];
  for (const line of lyrics.split("\n")) {
    const m = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (m?.[1]) found.push(m[1].toLowerCase());
  }
  return found;
}

/**
 * Lyrics have a section tag, in a plan or as plain text. Without one there is
 * no telling a song from an apology or an error page, so the reply is not used.
 */
export function parseGrokPlan(raw: string): SongPlan {
  if (raw.length > MAX_REPLY_CHARS) throw new ReplyTooLongError();
  const text = plainText(raw).trim();
  if (!text) throw new Error("Grok returned an empty reply");

  const found = findObject(text, PlanSchema);
  // Escapes such as \u0000 only become characters once the JSON is read.
  const lyrics = found ? plainText(found.lyrics).trim() : dropIntroduction(dropFenceLines(text));
  const isSong = found
    ? TAG_LINE.test(lyrics) || (SECTION_TAG.test(lyrics) && !isRefusal(lyrics))
    : TAG_LINE.test(lyrics) && !looksLikeJson(lyrics);
  if (!isSong) {
    if (isRefusal(found ? lyrics : spokenReply(text))) throw new GrokRefusalError();
    throw new Error("Grok didn't return structured lyrics");
  }

  const short = (value: string, max: number) => plainText(value).trim().slice(0, max);
  const sections = (found?.sections ?? []).map((name) => short(name, 40).toLowerCase()).filter(Boolean).slice(0, 12);
  return {
    lyrics,
    sections: sections.length > 0 ? sections : sectionsFromLyrics(lyrics),
    bpm: clampBpm(found?.bpm),
    keyScale: short(found?.keyScale ?? "", 20) || null,
    timeSignature: normalizeTime(found?.timeSignature),
    styleTags: (found?.styleTags ?? []).map((tag) => short(tag, 40)).filter(Boolean).slice(0, 8),
    structure: short(found?.structure ?? "", 200),
  };
}

export function friendlyGrokError(err: unknown, willFallback: boolean): string {
  const tail = willFallback
    ? " Using the local writer instead."
    : " The local lyrics writer isn't running — write the words yourself, or start Ollama.";
  return `${explainGrokError(err)}${tail}`;
}

/** What happened, in one sentence. The caller adds what happens next. */
export function explainGrokError(err: unknown, wanted: Wanted = LYRICS_WANTED): string {
  if (isErrorNamed(err, "GrokRefusalError")) {
    return `Grok declined this ${wanted.request}.`;
  }
  if (isErrorNamed(err, "GrokUnconfiguredError")) {
    return "Grok hybrid is on, but no API key is set.";
  }
  const msg = err instanceof Error ? err.message : "";
  if (/401|403|invalid api key|incorrect api key/i.test(msg)) {
    return "Grok rejected the API key.";
  }
  if (/429|rate limit/i.test(msg)) {
    return "Grok is rate-limiting requests.";
  }
  if (/offline|network|fetch|timed out|timeout|ECONN|ENOTFOUND|aborted/i.test(msg)) {
    return "Couldn't reach Grok.";
  }
  if (isErrorNamed(err, "UnusableReplyError") || /structured lyrics|empty reply/i.test(msg)) {
    return `Grok answered, but not with ${wanted.answer} Wavesmith can use.`;
  }
  return "Grok didn't answer.";
}
