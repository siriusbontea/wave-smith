/**
 * lib/writer/off.ts — the "no lyric writer" choice. Always unavailable, so the
 * writing buttons hide and the music engine's own lyric planner is used.
 */
import { WriterError, type TextWriter, type WriterStatus } from "./types";

export class OffWriter implements TextWriter {
  readonly provider = "off" as const;

  async status(): Promise<WriterStatus> {
    return { available: false, reason: "The lyric writer is turned off in Settings.", model: null };
  }

  async complete(): Promise<string> {
    throw new WriterError("The lyric writer is turned off in Settings.");
  }
}
