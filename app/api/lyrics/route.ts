/**
 * POST /api/lyrics — Generate Lyrics (spec §6.2/§9.2). Calls the SongWriter
 * seam (the writer chosen in Settings); 503 with the writer's own plain
 * reason when it is not ready (the UI hides the button, but a direct call
 * still gets an honest answer).
 *
 * Calls are serialized (lib/lyrics/serial.ts): the local LLM and the engine LM
 * share machine resources, and concurrent generations would contend.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getLyricsClient } from "@/lib/lyrics";
import { runSerial } from "@/lib/lyrics/serial";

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

  const client = getLyricsClient();
  const status = await client.status();
  if (!status.available) {
    return NextResponse.json(
      { error: status.reason ?? "The lyric writer is not available right now." },
      { status: 503 },
    );
  }

  try {
    const lyrics = await runSerial(() => client.generateLyrics(parsed.data));
    return NextResponse.json({ lyrics });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Lyric generation failed" },
      { status: 502 },
    );
  }
}
