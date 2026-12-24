/**
 * lib/writer/ollama.ts — the local writer: a model served by the person's own
 * Ollama (spec §6.2). Nothing leaves the computer.
 *
 * status() separates the two things that go wrong for a newcomer — Ollama not
 * running, and the chosen model not downloaded yet — because the fix differs
 * and the setup screen offers the download.
 */
import { env } from "@/lib/env";
import { WriterError, type CompletionRequest, type TextWriter, type WriterStatus } from "./types";

export interface OllamaModel {
  name: string;
  sizeBytes: number;
}

/** Models already downloaded, or null when Ollama is not reachable. */
export async function listOllamaModels(baseUrl: string = env.LYRICS_LLM_URL): Promise<OllamaModel[] | null> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: Array<{ name?: string; size?: number }> };
    return (body.models ?? [])
      .filter((m): m is { name: string; size?: number } => typeof m.name === "string")
      .map((m) => ({ name: m.name, sizeBytes: typeof m.size === "number" ? m.size : 0 }));
  } catch {
    return null;
  }
}

/** "qwen3:8b" matches "qwen3:8b"; a bare "qwen3" matches Ollama's implicit ":latest". */
export function hasOllamaModel(models: OllamaModel[], wanted: string): boolean {
  return models.some((m) => m.name === wanted || m.name === `${wanted}:latest`);
}

export class OllamaWriter implements TextWriter {
  readonly provider = "local" as const;

  constructor(
    private readonly model: string,
    private readonly baseUrl: string = env.LYRICS_LLM_URL,
  ) {}

  async status(): Promise<WriterStatus> {
    const models = await listOllamaModels(this.baseUrl);
    if (models === null) {
      return { available: false, reason: "Ollama is not running on this computer.", model: this.model };
    }
    if (!hasOllamaModel(models, this.model)) {
      return {
        available: false,
        reason: `The writing model "${this.model}" has not been downloaded yet.`,
        model: this.model,
      };
    }
    return { available: true, reason: null, model: this.model };
  }

  async complete(req: CompletionRequest): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          // Spec §6.2: lyric writing wants a warm, varied voice.
          options: { temperature: 0.9 },
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        }),
        // Local models can be slow to first token on a cold start.
        signal: AbortSignal.timeout(req.timeoutMs ?? 180_000),
      });
    } catch {
      throw new WriterError("Could not reach Ollama on this computer — is it running?");
    }
    if (!res.ok) {
      throw new WriterError(`Ollama error: HTTP ${res.status}`);
    }
    const body = (await res.json()) as { message?: { content?: string } };
    return body.message?.content ?? "";
  }
}
