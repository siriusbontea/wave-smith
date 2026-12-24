/**
 * POST /api/setup/engine-model { model } — download one of the music engine's
 *                                          planning models with the engine's
 *                                          own downloader.
 * GET  /api/setup/engine-model?model=…   — progress, for polling.
 *
 * Only the three models the engine publishes are accepted.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { engineModelProgress, startEngineModelDownload } from "@/lib/setup/downloads";
import { ENGINE_LM_MODELS } from "@/lib/setup/recommend";

export const dynamic = "force-dynamic";

const ModelSchema = z.enum(ENGINE_LM_MODELS.map((m) => m.name) as [string, ...string[]]);

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = z.object({ model: ModelSchema }).strict().safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  if (env.MOCK_ENGINE) {
    return NextResponse.json({ error: "Demo mode has no music engine to download models for." }, { status: 409 });
  }
  return NextResponse.json(startEngineModelDownload(parsed.data.model));
}

export async function GET(req: Request) {
  const parsed = ModelSchema.safeParse(new URL(req.url).searchParams.get("model") ?? "");
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  return NextResponse.json(engineModelProgress(parsed.data));
}
