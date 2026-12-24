/**
 * lib/lyrics/index.ts — SongWriter factory: the writer chosen in Settings for
 * real use, the mock when MOCK_ENGINE=1 (tests and demo mode get deterministic
 * lyrics with no model and no network, whatever Settings says).
 */
import { env } from "@/lib/env";
import { buildWriter } from "@/lib/writer";
import { MockLyricsClient } from "./mock";
import { WriterSongWriter } from "./tasks";
import type { SongWriter } from "./types";

const globalForLyrics = globalThis as unknown as {
  __wavesmithLyricsMock?: SongWriter;
};

export function getLyricsClient(): SongWriter {
  if (env.MOCK_ENGINE) {
    globalForLyrics.__wavesmithLyricsMock ??= new MockLyricsClient();
    return globalForLyrics.__wavesmithLyricsMock;
  }
  return new WriterSongWriter(buildWriter());
}

export * from "./types";
