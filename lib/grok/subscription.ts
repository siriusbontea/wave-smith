/**
 * lib/grok/subscription.ts — lyric plan through the user's Grok subscription.
 *
 * This is not the API-key hybrid. A missing CLI, a signed-out CLI, or any
 * other failure is returned to the lyrics route, which may fall back to the
 * local writer. It does not call xAI with XAI_API_KEY.
 */
import os from "node:os";
import { isErrorNamed } from "@/lib/error-name";
import { type GrokBuildError, runGrokBuild, type GrokBuildOutput } from "@/cli/grok-build.ts";
import {
  buildGrokMessages,
  LYRICS_WANTED,
  parseGrokPlan,
  type ChatMessage,
  type SongPlan,
  type Wanted,
} from "@/lib/grok/plan";
import { recordGrokUsage } from "@/lib/grok/usage";
import type { LyricsBrief } from "@/lib/lyrics/types";

export function planWithGrokSubscription(brief: LyricsBrief, abandoned?: AbortSignal): Promise<SongPlan> {
  return askGrokSubscription(buildGrokMessages(brief), parseGrokPlan, abandoned);
}

/** One run. `read` turns the answer into what was asked for, or throws. */
export async function askGrokSubscription<T>(
  messages: ChatMessage[],
  read: (answer: string) => T,
  abandoned?: AbortSignal,
): Promise<T> {
  const system = messages[0]?.content ?? "";
  const prompt = messages[1]?.content ?? "";
  const model = process.env.GROK_BUILD_MODEL?.trim() || undefined;
  const output = await runGrokBuild({
    prompt,
    systemPrompt: system,
    model,
    home: process.env.HOME?.trim() || os.homedir(),
    configuredPath: process.env.GROK_BIN?.trim() || undefined,
    signal: abandoned,
  });
  recordGrokUsage(usageFrom(output));
  return read(output.text);
}

function usageFrom(output: GrokBuildOutput) {
  return {
    model: output.model,
    inputTokens: output.inputTokens,
    outputTokens: output.outputTokens,
    reasoningTokens: output.reasoningTokens,
    totalTokens: output.totalTokens,
    costUsd: output.costUsd,
  };
}

export function friendlySubscriptionError(err: unknown, willFallback: boolean): string {
  const tail = willFallback
    ? " Using the local writer instead."
    : " The local lyrics writer isn't running — write the words yourself, or start Ollama.";
  return `${explainSubscriptionError(err)}${tail}`;
}

/** What happened, in one sentence. The caller adds what happens next. */
export function explainSubscriptionError(err: unknown, wanted: Wanted = LYRICS_WANTED): string {
  if (isErrorNamed<GrokBuildError>(err, "GrokBuildError")) {
    if (err.kind === "unauthenticated") {
      return "Grok Build is not signed in. Open Terminal and run `grok login`.";
    }
    if (err.kind === "missing") {
      if (/absolute path/.test(err.message)) return err.message;
      return "Grok Build CLI was not found. Install it, then open Terminal and run `grok login`.";
    }
    return err.message;
  }
  const message = err instanceof Error ? err.message : "";
  if (isErrorNamed(err, "UnusableReplyError") || /declined|didn't return structured lyrics|empty reply/i.test(message)) {
    return `Grok Build didn't return ${wanted.answer}.`;
  }
  return "Grok Build didn't answer.";
}
