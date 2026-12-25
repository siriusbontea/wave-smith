/**
 * POST /api/enhance — the Advanced-tab Enhance button (spec §9.2).
 * M0 verified the engine LM's plan is fetchable as a distinct step
 * (/format_input), so this populates the Advanced fields for user editing
 * before forging. 503 when the engine LM is unavailable, 409 when a hosted
 * engine is selected: neither has this step, and asking would be a paid call.
 *
 * Serialized like /api/lyrics: the engine's LLMHandler is shared and unqueued
 * (ENGINE_NOTES §3) — concurrent Enhance calls would contend.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getEngineClient } from "@/lib/engine";
import { hostedEngineInUse } from "@/lib/engine/choice";
import { needsLocalEngine } from "@/lib/engine/hosted-catalog";
import { ENGINE_NOT_RUNNING } from "@/lib/engine/types";
import { isErrorNamed } from "@/lib/error-name";
import { classifyRequest } from "@/lib/phone/access";
import { hideFolders } from "@/lib/phone/hide-folders";

export const dynamic = "force-dynamic";

const EnhanceSchema = z
  .object({
    prompt: z.string().trim().min(1).max(2000),
    lyrics: z.string().max(10_000).default(""),
    durationS: z.number().min(10).max(600).optional(),
    bpm: z.number().int().min(30).max(300).optional(),
    keyScale: z.string().max(20).optional(),
    timeSignature: z.enum(["2", "3", "4", "6"]).optional(),
  })
  .strict();

let chain: Promise<unknown> = Promise.resolve();

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = EnhanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  const hosted = hostedEngineInUse();
  if (hosted) return NextResponse.json({ error: needsLocalEngine("Enhance", hosted) }, { status: 409 });

  const run = chain.then(() => getEngineClient().enhance(parsed.data));
  chain = run.catch(() => undefined);
  try {
    return NextResponse.json(await run);
  } catch (err) {
    if (isErrorNamed(err, "EngineLmUnavailableError")) {
      return NextResponse.json(
        { error: "The engine's language model is not loaded yet — try again shortly." },
        { status: 503 },
      );
    }
    if (isErrorNamed(err, "EngineOfflineError")) {
      return NextResponse.json({ error: ENGINE_NOT_RUNNING }, { status: 503 });
    }
    const error = err instanceof Error ? err.message : "Enhance failed";
    return NextResponse.json({ error: classifyRequest(req) === "mac" ? error : hideFolders(error) }, { status: 502 });
  }
}
