/**
 * lib/lyrics/serial.ts — one writing job at a time, plus a short-lived
 * readiness cache.
 *
 * Serial: the local writing model and the music engine share this machine's
 * memory, and two generations at once would fight over it. Hosted writers do
 * not need this, but one queue for all keeps behaviour predictable (and keeps
 * a double-click from spending two paid requests).
 *
 * Readiness cache: /api/health is polled every few seconds; asking Ollama or
 * the Grok app each time would be wasteful. The answer is kept for 30 s and
 * dropped the moment Settings change.
 */
import { getLyricsClient } from "./index";
import type { SongWriterStatus } from "./types";

const globalForSerial = globalThis as unknown as {
  __wavesmithWriterChain?: Promise<unknown>;
  __wavesmithWriterStatus?: { at: number; status: SongWriterStatus } | null;
};

export function runSerial<T>(job: () => Promise<T>): Promise<T> {
  const previous = globalForSerial.__wavesmithWriterChain ?? Promise.resolve();
  const run = previous.then(job);
  // Keep the chain alive even when a job fails.
  globalForSerial.__wavesmithWriterChain = run.catch(() => undefined);
  return run;
}

const STATUS_TTL_MS = 30_000;

export async function cachedWriterStatus(): Promise<SongWriterStatus> {
  const cached = globalForSerial.__wavesmithWriterStatus;
  if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.status;
  const status = await getLyricsClient().status();
  globalForSerial.__wavesmithWriterStatus = { at: Date.now(), status };
  return status;
}

/** Call after any change to the writer choice, its model or its key. */
export function clearWriterStatusCache(): void {
  globalForSerial.__wavesmithWriterStatus = null;
}
