/**
 * GET /api/system — what this computer is, and which models suit it.
 * Read-only hardware scan plus the recommendations derived from it
 * (lib/setup). Backs the setup screen and Settings.
 */
import { NextResponse } from "next/server";
import { scanSystem } from "@/lib/setup/hardware";
import { ENGINE_LM_MODELS, WRITER_MODELS } from "@/lib/setup/recommend";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await scanSystem();
  return NextResponse.json({ ...report, writerModels: WRITER_MODELS, engineLmModels: ENGINE_LM_MODELS });
}
