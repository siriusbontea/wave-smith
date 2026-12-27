/**
 * lib/lyrics/tasks.ts — the small writing jobs beside lyrics: a fuller
 * description, and title ideas. What is asked, and how the answer is read.
 *
 * Every writer gets the same words, and has to answer with a JSON object that
 * holds the named field. Without that, an apology or an error page could not be
 * told from a description, and would end up in the box. As with lyrics
 * (lib/grok/plan.ts), an answer is text from another program: it has a size
 * limit, loses its control characters, and is never shown when it is not usable.
 */
import { z } from "zod";
import {
  findObject,
  GrokRefusalError,
  isRefusal,
  MAX_REPLY_CHARS,
  plainText,
  ReplyTooLongError,
  spokenReply,
  UnusableReplyError,
  type ChatMessage,
  type Wanted,
} from "@/lib/grok/plan";

/** The description box on Create is cut at this length (app/api/generate). */
export const MAX_DESCRIPTION_CHARS = 2000;
const MAX_TITLE_CHARS = 80;
const MAX_TITLES = 5;

export interface WritingTask<T> {
  messages: ChatMessage[];
  /** Reads a writer's whole answer, or throws. */
  read: (answer: string) => T;
  wanted: Wanted;
  /** "The local writer … instead." */
  did: string;
}

const ONLY_JSON = "No commentary, no markdown fences.";

export function describeTask(idea: string, instrumental = false): WritingTask<string> {
  return {
    messages: [
      {
        role: "system",
        content: `You help musicians describe the sound of a song for a music generator.

Rewrite the idea you are given as one description of at most 60 words. Start with what the song is about, as the person said it, because the lyrics are written from it. Then add genre, mood, instruments, tempo, voice and production, separated by commas.
Keep every specific wish. Write in the language of the idea. If the idea names an artist or a song, describe that sound instead of the name.

Return ONLY a JSON object with this key:
- description: the new description, on one line
${ONLY_JSON}`,
      },
      { role: "user", content: `Idea: ${idea}${instrumental ? "\nThis is an instrumental: describe no voice and no words." : ""}` },
    ],
    read: (answer) => readDescription(answer, idea),
    wanted: { request: "request", answer: "a description", whole: "a description" },
    did: "wrote this description",
  };
}

export function titlesTask(song: { prompt: string; lyrics: string }): WritingTask<string[]> {
  const parts = [
    song.prompt ? `Song description: ${song.prompt}` : null,
    song.lyrics ? `Lyrics:\n${song.lyrics}` : null,
  ];
  return {
    messages: [
      {
        role: "system",
        content: `You name songs. Suggest ${MAX_TITLES} titles for the song you are given.

At most 6 words each, all different. If there are lyrics, write the titles in their language.

Return ONLY a JSON object with this key:
- titles: array of ${MAX_TITLES} strings
${ONLY_JSON}`,
      },
      { role: "user", content: parts.filter(Boolean).join("\n\n") },
    ],
    read: readTitles,
    wanted: { request: "request", answer: "titles", whole: "a few titles" },
    did: "suggested these titles",
  };
}

function objectIn<T>(raw: string, schema: z.ZodType<T>): T {
  if (raw.length > MAX_REPLY_CHARS) throw new ReplyTooLongError();
  // Some models think out loud first.
  const text = plainText(raw.split("</think>").pop() ?? "").trim();
  const found = text.startsWith("<think>") ? null : findObject(text, schema);
  if (found) return found;
  throw isRefusal(spokenReply(text)) ? new GrokRefusalError() : new UnusableReplyError();
}

/** Escapes such as \u0000 only become characters once the JSON is read, so clean again. */
function oneLine(value: string): string {
  const text = plainText(value).replace(/\s+/g, " ").trim();
  const quoted = text.length > 1 && /^["“]/.test(text) && /["”]$/.test(text);
  return quoted ? text.slice(1, -1).trim() : text;
}

/*
 * "I cannot rewrite this because …" in the named field is an answer, not a
 * description. As with lyrics (isRefusal in lib/grok/plan.ts), it counts only
 * when the whole text is that and nothing else: a short text whose first
 * sentence refuses this request from start to end, with at most the usual
 * politeness after it. Love songs are full of "I can't help falling for you",
 * and a wrong guess throws away an answer that was paid for.
 */
const SELF_MAX_CHARS = 300;
const UNABLE = "(?:(?:i|we) )?(?:can't|cannot|can not|won't|will not|(?:(?:i'm|i am|we're|we are) )?(?:unable|not able|not going) to)(?: be able to)?";
const WRITING = "(?:rewrite|write|describe|create|generate|provide|produce|help|assist|fulfil|fulfill|comply|complete|process|improve)";
const REQUEST = "(?:this|that|(?:this|that|your|the|a|an|any|such|such a) (?:(?:explicit|sexual|violent|new|better|fuller) )?(?:request|prompt|description|content|idea|material|topic))";
const TASK = `${WRITING}(?: you)?(?: with)? ${REQUEST}`;
const REASON = "(?: (?:because|as|since|due to)\\b.*)?";
const REFUSES = new RegExp(
  `^(?:(?:(?:i'm |i am )?(?:very |so )?sorry|unfortunately|i apologi[sz]e),? (?:but )?)?(?:${[
    `${UNABLE} ${TASK}`,
    `(?:i|we) (?:must|have to) decline(?: ${REQUEST}| to ${TASK})?`,
    `(?:i'd|i would) (?:rather|prefer) not(?: to)? ${TASK}`,
    `(?:i'm|i am) not comfortable (?:rewriting|writing|describing|creating|helping with) ${REQUEST}`,
    "(?:this|that|the|your) (?:request|prompt) (?:contains|violates|goes against|is against|is not allowed|isn't allowed|can't be|cannot be)\\b.*",
  ].join("|")})${REASON}$`,
  "i",
);
/** "I can't describe this because it hurts" is a song. A refusal names a rule or the request. */
const NAMES_A_RULE = /\b(?:explicit|sexual|violen(?:t|ce)|inappropriate|harmful|offensive|hateful|illegal|copyright(?:ed)?|polic(?:y|ies)|guidelines?|rules?|content|request|prompt|allowed)\b/i;
const POLITE = /^(?:(?:i'm |i am )?sorry|please|try|perhaps|if you|let me know|feel free|you can|you could|could you|would you|i can|i'd be|i would be|happy to)\b/i;

function onlyRefuses(text: string): boolean {
  if (text.length > SELF_MAX_CHARS) return false;
  const [first, ...rest] = text
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .split(/[.!?]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  if (!first || !REFUSES.test(first)) return false;
  if (/ (?:because|as|since|due to) /i.test(first) && !NAMES_A_RULE.test(first)) return false;
  return rest.every((sentence) => REFUSES.test(sentence) || POLITE.test(sentence));
}

/** Without what cannot be seen: spaces, marks with nothing under them, and letters that are blank. */
function visible(text: string): string {
  return text.replace(/[\s\p{M}\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "");
}

/** `idea` is what the person wrote. */
export function readDescription(raw: string, idea = ""): string {
  const description = oneLine(objectIn(raw, z.object({ description: z.string() })).description);
  if (isRefusal(description)) throw new GrokRefusalError();
  if (!visible(description) || description.length > MAX_DESCRIPTION_CHARS) throw new UnusableReplyError();
  if (/^(?:<[a-z!/]|\{)/i.test(description)) throw new UnusableReplyError(); // a web page or more JSON
  if (onlyRefuses(description) && !onlyRefuses(idea)) throw new UnusableReplyError();
  return description;
}

export function readTitles(raw: string): string[] {
  const listed = objectIn(raw, z.object({ titles: z.array(z.unknown()) })).titles;
  const lines = listed
    .slice(0, 50)
    .filter((title) => typeof title === "string")
    .map(oneLine)
    .filter((title) => visible(title) && title.length <= MAX_TITLE_CHARS);
  const titles = lines.filter((title) => !isRefusal(title));
  if (titles.length === 0) throw lines.length > 0 ? new GrokRefusalError() : new UnusableReplyError();
  const seen = new Set<string>();
  return titles
    .filter((title) => {
      const key = title.toLowerCase().replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim();
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, MAX_TITLES);
}
