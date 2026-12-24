/**
 * POST /api/assist — the small writing jobs beside lyrics, done by the same
 * writer chosen in Settings:
 *
 *   { task: "polish", idea }            → { description }  a fuller description of the sound
 *   { task: "titles", prompt, lyrics? } → { titles }       a handful of title ideas
 *
 * 503 with the writer's plain reason when it is not ready; serialized with
 * lyric writing (lib/lyrics/serial.ts).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getLyricsClient } from "@/lib/lyrics";
import { runSerial } from "@/lib/lyrics/serial";

export const dynamic = "force-dynamic";

const AssistSchema = z.discriminatedUnion("task", [
  z.object({ task: z.literal("polish"), idea: z.string().trim().min(1).max(2000) }).strict(),
  z
    .object({
      task: z.literal("titles"),
      prompt: z.string().trim().min(1).max(2000),
      lyrics: z.string().max(10_000).optional(),
    })
    .strict(),
]);

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = AssistSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }

  const client = getLyricsClient();
  const status = await client.status();
  if (!status.available) {
    return NextResponse.json(
      { error: status.reason ?? "The lyric writer is not available right now." },
      { status: 503 },
    );
  }

  const input = parsed.data;
  try {
    if (input.task === "polish") {
      const description = await runSerial(() => client.polishDescription(input.idea));
      return NextResponse.json({ description });
    }
    const titles = await runSerial(() =>
      client.suggestTitles({ prompt: input.prompt, lyrics: input.lyrics }),
    );
    return NextResponse.json({ titles });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "The writer could not finish this request." },
      { status: 502 },
    );
  }
}
