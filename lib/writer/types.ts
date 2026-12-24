/**
 * lib/writer/types.ts — the text-writing seam.
 *
 * A "writer" is anything that can turn a short instruction into text: the
 * local Ollama model, the person's Grok subscription through the Grok CLI, or
 * a pay-per-use API. Lyric writing, description polishing and title ideas are
 * all built on this one interface (lib/lyrics/tasks.ts), so adding a provider
 * means implementing three methods and nothing else in the app changes.
 */
import type { LyricsProviderId } from "@/lib/providers/catalog";

export interface CompletionRequest {
  /** Standing instructions (the role and output rules). */
  system: string;
  /** This request. */
  user: string;
  /** Give up after this long (default per provider). */
  timeoutMs?: number;
}

export interface WriterStatus {
  available: boolean;
  /** Plain-language reason when not available; null when it is. */
  reason: string | null;
  /** Model that will answer, when known. */
  model: string | null;
}

export interface TextWriter {
  readonly provider: LyricsProviderId;
  /** Cheap readiness check — never sends a paid request. */
  status(): Promise<WriterStatus>;
  /** One instruction in, text out. Throws WriterError with a message fit to show. */
  complete(req: CompletionRequest): Promise<string>;
}

/** An error whose message is already written for the person using the app. */
export class WriterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WriterError";
  }
}
