/**
 * lib/setup/ollama.ts — the two things Settings asks a local Ollama for: which
 * writing models it has, and to download one (POST /api/pull, a stream of JSON
 * lines). Everything it sends is size-capped. Loopback only, as for lyrics.
 */
import { z } from "zod";
import { env } from "@/lib/env";
import { assertLoopbackBaseUrl } from "@/lib/phone/loopback";

const MAX_LIST_BYTES = 2 * 1024 * 1024;
const MAX_LINE_CHARS = 64 * 1024;
const MAX_LAYERS = 200;
/** Ollama sends a line several times a second while it downloads. */
const SILENCE_MS = 5 * 60_000;

function ollamaUrl(path: string): string {
  assertLoopbackBaseUrl(env.LYRICS_LLM_URL, "LYRICS_LLM_URL");
  return `${env.LYRICS_LLM_URL}${path}`;
}

const Tags = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        size: z.number().nonnegative().catch(0),
        /** Newer versions say what a model can do. */
        capabilities: z.array(z.string()).optional().catch(undefined),
      }),
    )
    .max(1000),
});

/** Models that can write, or null when Ollama does not answer. */
export async function listWriterModels(): Promise<Array<{ name: string; bytes: number }> | null> {
  try {
    const res = await fetch(ollamaUrl("/api/tags"), {
      signal: AbortSignal.timeout(2000),
      cache: "no-store",
      redirect: "error",
    });
    if (!res.ok || !res.body) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_LIST_BYTES) return null;
      chunks.push(chunk);
    }
    const { models } = Tags.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    return models
      .filter((m) => !m.capabilities || m.capabilities.includes("completion"))
      .map((m) => ({ name: m.name, bytes: m.size }));
  } catch {
    return null;
  }
}

const PullLine = z.object({
  status: z.string().optional(),
  digest: z.string().optional(),
  total: z.number().nonnegative().optional(),
  completed: z.number().nonnegative().optional(),
  error: z.string().optional(),
});

/** A model is several files, and each line is about one of them. Adds them up. */
export function foldPullLine(
  layers: Map<string, { total: number; completed: number }>,
  line: { digest?: string; total?: number; completed?: number },
): { completedBytes: number; totalBytes: number } {
  if (line.digest && line.total !== undefined && (layers.has(line.digest) || layers.size < MAX_LAYERS)) {
    layers.set(line.digest, { total: line.total, completed: Math.min(line.completed ?? 0, line.total) });
  }
  let completedBytes = 0;
  let totalBytes = 0;
  for (const layer of layers.values()) {
    completedBytes += layer.completed;
    totalBytes += layer.total;
  }
  return { completedBytes, totalBytes };
}

/** Returns when Ollama says it is done. Throws a sentence for the person otherwise. */
export async function pullWriterModel(
  model: string,
  signal: AbortSignal,
  onProgress: (completedBytes: number, totalBytes: number) => void,
): Promise<void> {
  const silence = new AbortController();
  const hangUp = () => silence.abort();
  let timer = setTimeout(hangUp, SILENCE_MS);
  try {
    const res = await fetch(ollamaUrl("/api/pull"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
      signal: AbortSignal.any([signal, silence.signal]),
      redirect: "error",
    }).catch((err: unknown) => {
      if (signal.aborted) throw err;
      throw new Error("Ollama did not answer. Is it running?");
    });
    if (!res.ok || !res.body) throw new Error(`Ollama refused the download (error ${res.status}).`);
    const layers = new Map<string, { total: number; completed: number }>();
    const decoder = new TextDecoder();
    let rest = "";
    let finished = false;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(hangUp, SILENCE_MS);
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      if (rest.length > MAX_LINE_CHARS) throw new Error("Ollama sent an answer Wavesmith cannot read.");
      for (const text of lines) {
        const line = readLine(text);
        if (!line) continue;
        if (line.error !== undefined) throw new Error(explainPullError(line.error));
        if (line.status === "success") finished = true;
        const { completedBytes, totalBytes } = foldPullLine(layers, line);
        onProgress(completedBytes, totalBytes);
      }
    }
    if (readLine(rest)?.status === "success") finished = true;
    if (!finished) throw new Error("The download stopped before it was finished.");
  } catch (err) {
    if (silence.signal.aborted && !signal.aborted) throw new Error("Ollama sent nothing for five minutes.");
    // A dropped connection reads "terminated" and similar.
    if (err instanceof TypeError) throw new Error("The connection to Ollama was lost.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function readLine(text: string): z.infer<typeof PullLine> | null {
  if (!text.trim() || text.length > MAX_LINE_CHARS) return null;
  try {
    const parsed = PullLine.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function explainPullError(raw: string): string {
  const text = raw.slice(0, 2000);
  if (/no space left/i.test(text)) return "The disk that Ollama uses is full.";
  if (/newer version/i.test(text)) return "This model needs a newer version of Ollama. Update Ollama, then try again.";
  if (/not exist|not found/i.test(text)) return "Ollama could not find this model.";
  if (/dial|lookup|timeout|connect|EOF|network/i.test(text)) {
    return "Ollama could not reach its download server. Check the internet connection.";
  }
  return "Ollama reported an error and stopped the download.";
}
