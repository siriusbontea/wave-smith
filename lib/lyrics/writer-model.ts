/**
 * lib/lyrics/writer-model.ts — which Ollama model writes lyrics: the choice from
 * Settings, else LYRICS_MODEL.
 */
import { env } from "@/lib/env";
import { getSetting, setSetting } from "@/lib/settings/queries";

const CHOICE = "writer_model";

export function writerModel(): string {
  return getSetting(CHOICE) || env.LYRICS_MODEL;
}

export function setWriterModel(name: string): void {
  setSetting(CHOICE, name);
}
