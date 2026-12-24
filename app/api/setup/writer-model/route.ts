/**
 * POST /api/setup/writer-model { model } — start downloading a writing model
 *                                          through Ollama (no-op if running).
 * GET  /api/setup/writer-model?model=…   — progress, for polling.
 *
 * Only an explicit click reaches POST; a download is several GB.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { clearWriterStatusCache } from "@/lib/lyrics/serial";
import { downloadProgress, ollamaPullKey, startOllamaPull } from "@/lib/setup/downloads";

export const dynamic = "force-dynamic";

// Ollama tags: name[:tag], optionally namespaced.
const ModelSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][\w.-]*(\/[a-z0-9][\w.-]*)?(:[\w.-]+)?$/i, "Not a model name");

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
    return NextResponse.json({ error: "Demo mode uses a built-in sample writer — there is nothing to download." }, { status: 409 });
  }
  return NextResponse.json(startOllamaPull(parsed.data.model));
}

export async function GET(req: Request) {
  const parsed = ModelSchema.safeParse(new URL(req.url).searchParams.get("model") ?? "");
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  const progress = downloadProgress(ollamaPullKey(parsed.data));
  // A finished download changes what the lyric writer can use.
  if (progress.state === "done") clearWriterStatusCache();
  return NextResponse.json(progress);
}
