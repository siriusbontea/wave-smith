/**
 * lib/lyrics/line.ts — one writing job at a time, for lyrics, descriptions and titles.
 *
 * The local writer and the engine's planning model share the machine, so every
 * route that asks a writer waits in this line. A job whose page has been closed
 * is skipped when its turn comes. The line is on globalThis because each route
 * can be bundled with a copy of this module.
 */

/** Nobody is waiting for the answer any more. */
export class AbandonedError extends Error {
  constructor() {
    super("This request was cancelled.");
    this.name = "AbandonedError";
  }
}

export function stopIfAbandoned(signal: AbortSignal): void {
  if (signal.aborted) throw new AbandonedError();
}

const shared = globalThis as unknown as { __wavesmithWritingLine?: Promise<unknown> };

export function inWritingLine<T>(job: () => Promise<T>): Promise<T> {
  const run = (shared.__wavesmithWritingLine ?? Promise.resolve()).then(job);
  shared.__wavesmithWritingLine = run.catch(() => undefined);
  return run;
}
