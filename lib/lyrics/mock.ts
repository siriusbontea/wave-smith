/**
 * lib/lyrics/mock.ts — MockLyricsClient: canned structured lyrics for tests
 * and demo mode (spec §6.2). No model, no network.
 */
import type { LyricsBrief, SongWriter, SongWriterStatus, TitleBrief } from "./types";

export class MockLyricsClient implements SongWriter {
  async status(): Promise<SongWriterStatus> {
    return { provider: "local", available: true, reason: null, model: "mock" };
  }

  async available(): Promise<boolean> {
    return true;
  }

  async generateLyrics(brief: LyricsBrief): Promise<string> {
    return [
      "[verse]",
      `Walking through the story of ${brief.prompt.slice(0, 40)}`,
      "Every line a picture in my mind",
      "[chorus]",
      "Sing it back, sing it true",
      "Mock lyrics written just for you",
      "[verse]",
      "Second verse to carry on the theme",
      "Holding every color of the dream",
      "[chorus]",
      "Sing it back, sing it true",
      "Mock lyrics written just for you",
    ].join("\n");
  }

  async polishDescription(idea: string): Promise<string> {
    return `${idea.trim()}, warm analog synths, steady mid-tempo groove, close intimate vocals, wide polished mix`;
  }

  async suggestTitles(brief: TitleBrief): Promise<string[]> {
    const seed = brief.prompt.trim().split(/\s+/).slice(0, 2).join(" ") || "Untitled";
    return [`${seed} Nights`, "Mock Title Two", "Mock Title Three", "Mock Title Four", "Mock Title Five"];
  }
}
