/**
 * POST /api/system/download — start or cancel a model download, or remove what
 * a stopped one left. Progress is part of GET /api/system.
 *
 * Only the models named in lib/setup/recommend.ts are accepted, so no text from
 * a request reaches a command line or a path. Refused for a paired phone, in
 * demo mode and while setup is running.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { refuseUnlessComputer } from "@/lib/setup/computer-only";
import { cancelDownload, downloadView, removeUnfinished, startDownload } from "@/lib/setup/downloads";
import { planningAdvice } from "@/lib/setup/hardware";
import { downloadRefusal, PLANNING_MODEL_NAMES, WRITER_TAGS } from "@/lib/setup/recommend";

export const dynamic = "force-dynamic";

const Schema = z.union([
  z.object({ action: z.literal("start"), planningModel: z.enum(PLANNING_MODEL_NAMES) }).strict(),
  z.object({ action: z.literal("start"), writerModel: z.enum(WRITER_TAGS) }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("remove"), planningModel: z.enum(PLANNING_MODEL_NAMES) }).strict(),
]);

export async function POST(req: Request) {
  const denied = refuseUnlessComputer(req);
  if (denied) return denied;
  const parsed = Schema.safeParse(await req.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  if (env.MOCK_ENGINE) {
    return NextResponse.json({ error: "Demo mode uses no models, so there is nothing to download." }, { status: 409 });
  }
  const body = parsed.data;
  let refusal: string | null = null;
  if (body.action === "cancel") {
    refusal = (await cancelDownload()) ? null : "No download is running.";
  } else if (body.action === "remove") {
    refusal = await removeUnfinished(body.planningModel);
  } else if ("planningModel" in body) {
    const model = body.planningModel;
    const refused = async () => downloadRefusal(model, await planningAdvice());
    refusal = await startDownload({ kind: "planning", model, refusal: refused });
  } else {
    refusal = await startDownload({ kind: "writer", model: body.writerModel });
  }
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 });
  return NextResponse.json({ download: downloadView() }, { status: body.action === "start" ? 202 : 200 });
}
