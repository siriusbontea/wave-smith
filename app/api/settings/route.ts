/**
 * GET  /api/settings — read app settings + storage stats.
 * PATCH /api/settings — update user preferences (theme, onboarding flag).
 */
import fs from "node:fs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { listSettings, setSetting } from "@/lib/settings/queries";
import { getEngineClient } from "@/lib/engine";
import { cachedWriterStatus } from "@/lib/lyrics/serial";
import { lastGenerationStats } from "@/lib/queue/stats";

export const dynamic = "force-dynamic";

function dirSizeBytes(dir: string): number {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(/*turbopackIgnore: true*/ dir, { withFileTypes: true })) {
    const p = `${dir}/${entry.name}`;
    if (entry.isDirectory()) total += dirSizeBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

export async function GET() {
  const engine = await getEngineClient()
    .health()
    .catch(() => ({
      state: "offline" as const,
      modelsInitialized: false,
      llmInitialized: false,
      loadedModel: null,
      loadedLmModel: null,
    }));
  const lyrics = await cachedWriterStatus().catch(() => null);
  const settings = listSettings();
  return NextResponse.json({
    settings,
    paths: {
      dataDir: env.dataDir,
      audioDir: env.audioDir,
      engineDir: env.ENGINE_DIR,
    },
    storage: {
      audioBytes: dirSizeBytes(env.audioDir),
      dbBytes: fs.existsSync(env.dbPath) ? fs.statSync(env.dbPath).size : 0,
    },
    engine,
    lyrics: { available: lyrics?.available ?? false, model: lyrics?.model ?? "" },
    mockEngine: env.MOCK_ENGINE,
    // Measured, not quoted: the most recent real forge on this machine.
    lastGeneration: lastGenerationStats(),
  });
}

const PatchSchema = z
  .object({
    theme: z.enum(["dark", "light", "system"]).optional(),
    onboardingComplete: z.boolean().optional(),
  })
  .strict();

export async function PATCH(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  if (parsed.data.theme !== undefined) setSetting("theme", parsed.data.theme);
  if (parsed.data.onboardingComplete !== undefined) {
    setSetting("onboarding_complete", parsed.data.onboardingComplete ? "1" : "0");
  }
  return NextResponse.json({ ok: true });
}
