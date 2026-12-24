/**
 * POST /api/generate — the Forge endpoint. Validates the request (zod),
 * enqueues a generate job, returns { jobId } immediately. Progress is observed
 * via GET /api/jobs (1s polling, spec §3).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { hostedEngineInUse } from "@/lib/engine/choice";
import { HOSTED_ENGINES } from "@/lib/engine/hosted-catalog";
import { env } from "@/lib/env";
import { getQueue } from "@/lib/queue";
import { NO_HOSTED_FORGE_DURING_SETUP } from "@/lib/setup/progress";
import { readSetupStatus } from "@/lib/setup/status";

export const dynamic = "force-dynamic";

const GenerateSchema = z
  .object({
    prompt: z.string().trim().min(1, "Describe the song you want").max(2000),
    lyrics: z.string().max(10_000).default(""),
    instrumental: z.boolean().default(false),
    durationS: z.number().min(10).max(600).optional(),
    bpm: z.number().int().min(30).max(300).optional(),
    keyScale: z.string().max(20).optional(),
    timeSignature: z.enum(["2", "3", "4", "6"]).optional(),
    vocalLanguage: z.string().max(10).optional(),
    variations: z.number().int().min(1).max(4).default(2),
    seed: z.number().int().min(0).max(0xffffffff).optional(),
    idempotencyKey: z.string().min(8).max(80).optional(),
    /** "Test generation" in Settings. Never sent to a service that charges. */
    test: z.boolean().default(false),
  })
  .strict();

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = GenerateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", issues: parsed.error.issues },
      { status: 400 },
    );
  }
  const { test, ...payload } = parsed.data;
  const hosted = hostedEngineInUse();
  // The page hides the button, but a tab from before the switch still has it.
  if (test && hosted) {
    const { name, company } = HOSTED_ENGINES[hosted];
    return NextResponse.json(
      { error: `${name} is selected, and ${company} would charge for a test. Nothing was sent.` },
      { status: 409 },
    );
  }
  if (hosted && readSetupStatus(env.dataDir).running) {
    return NextResponse.json({ error: `${NO_HOSTED_FORGE_DURING_SETUP} Nothing was sent.` }, { status: 409 });
  }
  const placed = getQueue().submit("generate", payload);
  return NextResponse.json({ jobId: placed.id, merged: placed.merged }, { status: 202 });
}
