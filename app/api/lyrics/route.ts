/**
 * POST /api/lyrics — write lyrics (and, with a hosted service, a song plan).
 *
 * Local only is the default: Ollama when it is running, otherwise 503.
 * Grok hybrid calls xAI with an API key. Grok subscription calls the local
 * Grok Build CLI. Either one falls back to the local writer on failure, and
 * subscription never uses the API key. "Another service" calls the one the
 * person chose with its own key, and falls back to the local writer only, never
 * to a second paid service. Unrestricted mode calls none of them.
 * This route does not filter lyric text on the local path.
 *
 * Calls are serialized: the local LLM and the engine LM share the machine.
 * When the page that asked is closed, a call still in line is skipped and a
 * hosted one that is running is stopped, so nobody pays for a lost answer.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { GrokClient } from "@/lib/grok/client";
import {
  grokAllowed,
  serviceAllowed,
  subscriptionAllowed,
  getConnectionMode,
  getLyricsPolicy,
} from "@/lib/grok/mode";
import { friendlyGrokError } from "@/lib/grok/plan";
import { readGrokApiKey } from "@/lib/grok/secrets";
import { friendlySubscriptionError, planWithGrokSubscription } from "@/lib/grok/subscription";
import { getLyricsClient } from "@/lib/lyrics";
import type { LyricsBrief } from "@/lib/lyrics/types";
import { LYRIC_SERVICES } from "@/lib/providers/catalog";
import { explainServiceError, planWithService } from "@/lib/providers/client";
import { resolveService, summarizeService } from "@/lib/providers/service";

export const dynamic = "force-dynamic";

const LyricsSchema = z
  .object({
    prompt: z.string().trim().min(1).max(2000),
    tags: z.array(z.string().max(40)).max(10).default([]),
    explicit: z.boolean().default(false),
    structureHints: z.string().max(200).optional(),
    language: z.string().max(30).optional(),
  })
  .strict();

/** Nobody is waiting for the lyrics any more. */
class AbandonedError extends Error {
  constructor() {
    super("This request was cancelled.");
    this.name = "AbandonedError";
  }
}

function stopIfAbandoned(signal: AbortSignal): void {
  if (signal.aborted) throw new AbandonedError();
}

let chain: Promise<unknown> = Promise.resolve();

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = LyricsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const brief: LyricsBrief = parsed.data;
  const run = chain.then(() => writeLyrics(brief, req.signal));
  chain = run.catch(() => undefined);
  try {
    return NextResponse.json(await run);
  } catch (err) {
    if (err instanceof AbandonedError) return NextResponse.json({ error: err.message }, { status: 499 });
    const message = err instanceof Error ? err.message : "Lyric generation failed";
    const status = /isn't running|isn't configured|no API key|Unrestricted/.test(message) ? 503 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

/** The local writer after another service could not do it. `reason` is a full sentence. */
async function writeLocallyInstead(brief: LyricsBrief, reason: string, signal: AbortSignal) {
  stopIfAbandoned(signal);
  const local = getLyricsClient();
  if (!(await local.available())) {
    throw new Error(
      `${reason} The local lyrics writer isn't running — write the words yourself, or start Ollama.`,
    );
  }
  let lyrics: string;
  try {
    lyrics = await local.generateLyrics(brief);
  } catch {
    throw new Error(`${reason} The local writer was tried next and didn't finish either.`);
  }
  return {
    lyrics,
    source: "local" as const,
    notice: `${reason} The local writer wrote these lyrics instead.`,
    plan: null,
  };
}

async function writeWithService(brief: LyricsBrief, signal: AbortSignal) {
  const state = resolveService();
  if ("missing" in state) return writeLocallyInstead(brief, state.missing, signal);
  const { id } = state.ready;
  try {
    const plan = await planWithService(state.ready, brief, signal);
    return { lyrics: plan.lyrics, source: "service" as const, service: LYRIC_SERVICES[id].name, notice: null, plan };
  } catch (err) {
    return writeLocallyInstead(brief, explainServiceError(err, id), signal);
  }
}

async function writeLyrics(brief: LyricsBrief, signal: AbortSignal) {
  stopIfAbandoned(signal);
  const local = getLyricsClient();
  const mode = getConnectionMode();
  const unrestrictedSkip = mode !== "local" && getLyricsPolicy() === "unrestricted";
  const skipped = mode === "service" ? (summarizeService().name ?? "the other service") : "Grok";

  if (serviceAllowed()) return writeWithService(brief, signal);

  if (subscriptionAllowed()) {
    try {
      const plan = await planWithGrokSubscription(brief, signal);
      return {
        lyrics: plan.lyrics,
        source: "grok-subscription" as const,
        notice: null,
        plan,
      };
    } catch (err) {
      stopIfAbandoned(signal);
      if (await local.available()) {
        const lyrics = await local.generateLyrics(brief);
        return {
          lyrics,
          source: "local" as const,
          notice: friendlySubscriptionError(err, true),
          plan: null,
        };
      }
      throw new Error(friendlySubscriptionError(err, false));
    }
  }

  if (grokAllowed()) {
    if (!readGrokApiKey().key) {
      if (await local.available()) {
        const lyrics = await local.generateLyrics(brief);
        return {
          lyrics,
          source: "local" as const,
          notice: "Grok hybrid is on, but no API key is set. Wrote lyrics locally instead.",
          plan: null,
        };
      }
      throw new Error(
        "Grok hybrid is on, but no API key is set. The local lyrics writer isn't running — write the words yourself, switch to Local only, or add a key in Settings.",
      );
    }

    try {
      const plan = await new GrokClient().planLyrics(brief, signal);
      return {
        lyrics: plan.lyrics,
        source: "grok" as const,
        notice: null,
        plan,
      };
    } catch (err) {
      stopIfAbandoned(signal);
      if (await local.available()) {
        const lyrics = await local.generateLyrics(brief);
        return {
          lyrics,
          source: "local" as const,
          notice: friendlyGrokError(err, true),
          plan: null,
        };
      }
      throw new Error(friendlyGrokError(err, false));
    }
  }

  if (!(await local.available())) {
    if (unrestrictedSkip) {
      throw new Error(
        `Unrestricted lyrics keeps ${skipped} off, and the local lyrics writer isn't running. Write the words yourself, or turn unrestricted off.`,
      );
    }
    throw new Error("Lyrics LLM unavailable — is Ollama running with the configured model?");
  }

  const lyrics = await local.generateLyrics(brief);
  return {
    lyrics,
    source: "local" as const,
    notice: unrestrictedSkip
      ? `Unrestricted lyrics stays on this machine — ${skipped} is not used.`
      : null,
    plan: null,
  };
}
