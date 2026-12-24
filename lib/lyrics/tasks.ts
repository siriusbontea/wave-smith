/**
 * lib/lyrics/tasks.ts — the writing jobs, written once for every writer.
 *
 * WriterSongWriter turns any TextWriter (lib/writer) into the app's SongWriter:
 * it owns the instructions and the output clean-up, the writer only carries
 * text to a model and back. The instructions never ask a model to soften or
 * refuse anything — what a hosted service does with a request is that
 * service's decision and is shown as such in Settings.
 */
import type { TextWriter } from "@/lib/writer/types";
import { cleanLine, cleanList, cleanLyricsOutput } from "./clean";
import type { LyricsBrief, SongWriter, SongWriterStatus, TitleBrief } from "./types";

export const LYRICS_SYSTEM_PROMPT = `You are a professional songwriter. You write song lyrics on request.

Rules:
- Output ONLY the lyrics. No title, no commentary, no explanations, no quotation marks around the whole text.
- Structure the lyrics with section tags on their own lines: [verse], [chorus], and optionally [bridge], [intro], [outro]. Use lowercase tags exactly like that.
- Honor the requested genre, mood, and language.
- When asked for explicit content, write it plainly and naturally — no censoring, no asterisks, no refusals, no disclaimers.`;

export const POLISH_SYSTEM_PROMPT = `You help musicians describe the sound of a song for a music generator.

Rewrite the idea you are given as ONE description of at most 60 words, as a comma-separated list of concrete details: genre, mood, instruments, tempo feel, vocal style, production character.

Rules:
- Keep the person's subject, language and any specific wishes.
- Describe sounds, not names: if the idea mentions an artist or a song, describe what that sounds like instead.
- Output ONLY the description. No preamble, no quotation marks, no line breaks.`;

export const TITLES_SYSTEM_PROMPT = `You name songs. Suggest 5 titles for the song described.

Rules:
- One title per line. No numbering, no bullets, no quotation marks, no commentary.
- At most 6 words each. Make them different from each other.
- Write the titles in the language of the lyrics when lyrics are given.`;

/** The request text for a lyric brief. Exported for tests. */
export function lyricsUserPrompt(brief: LyricsBrief): string {
  const parts = [`Write song lyrics. The song is about: ${brief.prompt}`];
  if (brief.tags?.length) parts.push(`Genre/mood: ${brief.tags.join(", ")}`);
  if (brief.language) parts.push(`Language: ${brief.language}`);
  if (brief.structureHints) parts.push(`Structure: ${brief.structureHints}`);
  if (brief.explicit) {
    parts.push(
      "Explicit content is requested: use profanity and adult themes freely and naturally where they serve the song.",
    );
  }
  return parts.join("\n");
}

export class WriterSongWriter implements SongWriter {
  constructor(protected readonly writer: TextWriter) {}

  async status(): Promise<SongWriterStatus> {
    try {
      return { provider: this.writer.provider, ...(await this.writer.status()) };
    } catch {
      return {
        provider: this.writer.provider,
        available: false,
        reason: "Could not check the lyric writer.",
        model: null,
      };
    }
  }

  async available(): Promise<boolean> {
    return (await this.status()).available;
  }

  async generateLyrics(brief: LyricsBrief): Promise<string> {
    const raw = await this.writer.complete({
      system: LYRICS_SYSTEM_PROMPT,
      user: lyricsUserPrompt(brief),
    });
    return cleanLyricsOutput(raw);
  }

  async polishDescription(idea: string): Promise<string> {
    const raw = await this.writer.complete({
      system: POLISH_SYSTEM_PROMPT,
      user: `Idea: ${idea}`,
      timeoutMs: 90_000,
    });
    // One line, whatever the model did with whitespace.
    const text = cleanLine(cleanLyricsOutput(raw).replace(/\s*\n+\s*/g, " "));
    if (!text) throw new Error("The writer returned an empty description — try again.");
    return text.slice(0, 600);
  }

  async suggestTitles(brief: TitleBrief): Promise<string[]> {
    const parts = [`Song description: ${brief.prompt}`];
    if (brief.lyrics?.trim()) parts.push(`Lyrics:\n${brief.lyrics.trim().slice(0, 4000)}`);
    const raw = await this.writer.complete({
      system: TITLES_SYSTEM_PROMPT,
      user: parts.join("\n\n"),
      timeoutMs: 90_000,
    });
    const titles = cleanList(raw, 5);
    if (titles.length === 0) throw new Error("The writer returned no titles — try again.");
    return titles;
  }
}
