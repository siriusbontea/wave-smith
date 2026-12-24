/**
 * lib/lyrics/ollama.ts — OllamaLyricsClient: lyric writing via a user-run
 * Ollama instance (spec §6.2). Endpoint/model default to LYRICS_LLM_URL /
 * LYRICS_MODEL; Settings can choose another model.
 *
 * The instructions and output clean-up are shared with every other writer
 * (lib/lyrics/tasks.ts, lib/lyrics/clean.ts); this class only says "use the
 * local Ollama writer". Temperature 0.9 is set in lib/writer/ollama.ts.
 */
import { env } from "@/lib/env";
import { OllamaWriter } from "@/lib/writer/ollama";
import { WriterSongWriter } from "./tasks";

export class OllamaLyricsClient extends WriterSongWriter {
  constructor(baseUrl: string = env.LYRICS_LLM_URL, model: string = env.LYRICS_MODEL) {
    super(new OllamaWriter(model, baseUrl));
  }
}

export { cleanLyricsOutput } from "./clean";
