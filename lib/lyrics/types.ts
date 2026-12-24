/**
 * lib/lyrics/types.ts — the LyricsClient seam (spec §6.2).
 *
 * Wavesmith applies NO content filtering to lyrics — explicit language is the
 * user's call, like in any DAW. M0 found the engine's built-in planner is not
 * censored in practice either; this seam exists primarily for lyric QUALITY
 * (a dedicated writer beats the 1.7B music-planner at craft) and stays fully
 * optional: when available() is false the writing buttons hide and nothing
 * else changes.
 *
 * SongWriter is the same seam grown to cover the other small writing jobs a
 * songwriter hands off — tightening a description, naming a song — so one
 * chosen writer (local, Grok subscription or API key) serves all of them.
 */
import type { LyricsProviderId } from "@/lib/providers/catalog";

export interface LyricsBrief {
  /** What the song is about / the vibe (usually the Create-page prompt). */
  prompt: string;
  /** Genre/mood tags to honor. */
  tags?: string[];
  /** Write explicit content plainly — no censoring, asterisks, or disclaimers. */
  explicit?: boolean;
  /** Structure hints, e.g. "verse-chorus-verse-chorus-bridge-chorus". */
  structureHints?: string;
  /** Lyric language (engine vocal_language code or plain name). */
  language?: string;
}

export interface LyricsClient {
  /** Is the chosen writer ready to use right now? */
  available(): Promise<boolean>;
  /** Returns lyrics formatted with the engine's structure tags ([verse], [chorus], ...). */
  generateLyrics(brief: LyricsBrief): Promise<string>;
}

export interface SongWriterStatus {
  provider: LyricsProviderId;
  available: boolean;
  /** Plain-language reason when not available. */
  reason: string | null;
  model: string | null;
}

export interface TitleBrief {
  prompt: string;
  lyrics?: string;
}

export interface SongWriter extends LyricsClient {
  status(): Promise<SongWriterStatus>;
  /** Rewrite a rough idea as a fuller description of the sound. */
  polishDescription(idea: string): Promise<string>;
  /** A handful of title ideas, best first. */
  suggestTitles(brief: TitleBrief): Promise<string[]>;
}
