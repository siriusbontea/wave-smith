/**
 * GET   /api/system — what this computer is, which models suit it, which are
 *                     here, and how a download is going (lib/setup/hardware.ts).
 * PATCH /api/system — choose the planning model or the writing model.
 *
 * For the computer only. A paired phone may not change the engine, and is not
 * told what the computer is.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { planningLoad, setPlanningChoice } from "@/lib/engine/planning-model";
import { env } from "@/lib/env";
import { setWriterModel } from "@/lib/lyrics/writer-model";
import { refuseUnlessComputer } from "@/lib/setup/computer-only";
import { describeSystem, planningAdvice } from "@/lib/setup/hardware";
import { modelReady } from "@/lib/setup/model-files";
import { listWriterModels } from "@/lib/setup/ollama";
import { LARGER_WARNING, largerThanSuggested, PLANNING_MODEL_NAMES, planningLabel } from "@/lib/setup/recommend";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const denied = refuseUnlessComputer(req);
  if (denied) return denied;
  return NextResponse.json(await describeSystem());
}

const PatchSchema = z.union([
  z.object({ planningModel: z.enum(PLANNING_MODEL_NAMES) }).strict(),
  z.object({ writerModel: z.string().min(1).max(200) }).strict(),
]);

export async function PATCH(req: Request) {
  const denied = refuseUnlessComputer(req);
  if (denied) return denied;
  const parsed = PatchSchema.safeParse(await req.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  const refuse = (error: string) => NextResponse.json({ error }, { status: 409 });
  if (env.MOCK_ENGINE) return refuse("Demo mode uses no models, so there is nothing to choose.");

  if ("planningModel" in parsed.data) {
    const model = parsed.data.planningModel;
    if (!modelReady(model)) return refuse(`${planningLabel(model)} is not on this computer yet. Download it first.`);
    setPlanningChoice(model);
    // The engine's opinion is a warning. The person may know better, and must always get back.
    const larger = largerThanSuggested(model, await planningAdvice());
    return NextResponse.json({ next: await planningLoad(), warning: larger ? `${planningLabel(model)} is ${LARGER_WARNING}` : null });
  }

  const installed = await listWriterModels();
  if (!installed) return refuse("Ollama did not answer. Is it running?");
  const model = parsed.data.writerModel;
  if (!installed.some((m) => m.name === model)) return refuse("Ollama does not have this model.");
  setWriterModel(model);
  return NextResponse.json({ chosen: model });
}
