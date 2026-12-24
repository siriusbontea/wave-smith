/**
 * lib/lyrics/ask.ts — who does a small writing job, and what is said about it.
 *
 * The rules are the ones for lyrics (app/api/lyrics/route.ts): the mode chosen
 * in Settings decides who is asked; Local only and Unrestricted lyrics never
 * reach another company; one request, no retry; after a failure the local
 * writer, never a second paid service; nothing is sent once nobody waits.
 * The clients, and the sentences about their failures, are the same ones too.
 */
import { GrokClient } from "@/lib/grok/client";
import { getConnectionMode, getLyricsPolicy, grokAllowed, serviceAllowed, subscriptionAllowed } from "@/lib/grok/mode";
import { explainGrokError, GrokRefusalError, ReplyTooLongError, UnusableReplyError } from "@/lib/grok/plan";
import { askGrokSubscription, explainSubscriptionError } from "@/lib/grok/subscription";
import { getLyricsClient } from "@/lib/lyrics";
import { askService, explainServiceError } from "@/lib/providers/client";
import { resolveService, summarizeService } from "@/lib/providers/service";
import { stopIfAbandoned } from "./line";
import type { WritingTask } from "./tasks";

export interface Written<T> {
  value: T;
  source: "grok" | "grok-subscription" | "service" | "local";
  /** Something the person should know, or null. */
  notice: string | null;
}

/** Ends with a sentence that can be shown, and the HTTP status that goes with it. */
export class WritingError extends Error {
  constructor(
    message: string,
    readonly status: 502 | 503,
  ) {
    super(message);
    this.name = "WritingError";
  }
}

/** The hosted writer that Unrestricted lyrics keeps out, by name, or null. */
export function keptOut(): string | null {
  const mode = getConnectionMode();
  if (mode === "local" || getLyricsPolicy() !== "unrestricted") return null;
  return mode === "service" ? (summarizeService().name ?? "the other service") : "Grok";
}

export async function askWriter<T>(task: WritingTask<T>, signal: AbortSignal): Promise<Written<T>> {
  stopIfAbandoned(signal);

  if (serviceAllowed()) {
    const state = resolveService();
    if ("missing" in state) return askLocalInstead(task, state.missing, signal);
    const { id } = state.ready;
    try {
      const value = await askService(state.ready, task.messages, task.read, signal);
      return { value, source: "service", notice: null };
    } catch (err) {
      return askLocalInstead(task, explainServiceError(err, id, task.wanted), signal);
    }
  }

  if (subscriptionAllowed()) {
    try {
      const value = await askGrokSubscription(task.messages, task.read, signal);
      return { value, source: "grok-subscription", notice: null };
    } catch (err) {
      return askLocalInstead(task, explainSubscriptionError(err, task.wanted), signal);
    }
  }

  if (grokAllowed()) {
    try {
      const value = await new GrokClient().ask(task.messages, task.read, signal);
      return { value, source: "grok", notice: null };
    } catch (err) {
      return askLocalInstead(task, explainGrokError(err, task.wanted), signal);
    }
  }

  const skipped = keptOut();
  const local = getLyricsClient();
  if (!(await local.available())) {
    throw new WritingError(
      skipped
        ? `Unrestricted lyrics keeps ${skipped} off, and the local writer isn't available, so nothing was written.`
        : "The local writer isn't available, so nothing was written. Settings says what it needs.",
      503,
    );
  }
  stopIfAbandoned(signal);
  try {
    const value = task.read(await local.write(task.messages, signal));
    return {
      value,
      source: "local",
      notice: skipped ? `Unrestricted lyrics stays on this machine — ${skipped} is not used.` : null,
    };
  } catch (err) {
    stopIfAbandoned(signal);
    const answered = [UnusableReplyError, GrokRefusalError, ReplyTooLongError].some((kind) => err instanceof kind);
    throw new WritingError(
      answered
        ? `The local writer answered, but not with ${task.wanted.answer} Wavesmith can use. Try again.`
        : "The local writer didn't finish. Try again.",
      502,
    );
  }
}

/** After another service could not do it. `reason` is a full sentence. */
async function askLocalInstead<T>(task: WritingTask<T>, reason: string, signal: AbortSignal): Promise<Written<T>> {
  stopIfAbandoned(signal);
  const local = getLyricsClient();
  if (!(await local.available())) {
    throw new WritingError(`${reason} The local writer isn't available either, so nothing was written.`, 503);
  }
  stopIfAbandoned(signal);
  try {
    const value = task.read(await local.write(task.messages, signal));
    return { value, source: "local", notice: `${reason} The local writer ${task.did} instead.` };
  } catch {
    stopIfAbandoned(signal);
    throw new WritingError(`${reason} The local writer was tried next and didn't manage it either.`, 502);
  }
}
