/**
 * POST /api/assist — the small writing jobs beside lyrics, done by the writer
 * chosen in Settings:
 *
 *   { task: "describe", idea, instrumental? } → { description, source, notice }
 *   { task: "titles", prompt?, lyrics? }      → { titles, source, notice }
 *
 * Who is asked, and what happens after a failure: lib/lyrics/ask.ts. A paired
 * phone can use this as it can use /api/lyrics, and sees no more of the setup.
 * Nothing is stored here. The page puts the answer in a box, with Undo.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { askWriter, WritingError } from "@/lib/lyrics/ask";
import { AbandonedError, inWritingLine } from "@/lib/lyrics/line";
import { describeTask, MAX_DESCRIPTION_CHARS, titlesTask } from "@/lib/lyrics/tasks";

export const dynamic = "force-dynamic";

const AssistSchema = z.discriminatedUnion("task", [
  z
    .object({
      task: z.literal("describe"),
      idea: z.string().trim().min(1).max(MAX_DESCRIPTION_CHARS),
      instrumental: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      task: z.literal("titles"),
      prompt: z.string().trim().max(2000).default(""),
      lyrics: z.string().trim().max(10_000).default(""),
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
  const input = parsed.data;
  if (input.task === "titles" && !input.prompt && !input.lyrics) {
    return NextResponse.json({ error: "This song has no description and no lyrics to go by." }, { status: 400 });
  }

  try {
    if (input.task === "describe") {
      const { value, ...rest } = await inWritingLine(() => askWriter(describeTask(input.idea, input.instrumental), req.signal));
      return NextResponse.json({ description: value, ...rest });
    }
    const { value, ...rest } = await inWritingLine(() => askWriter(titlesTask(input), req.signal));
    return NextResponse.json({ titles: value, ...rest });
  } catch (err) {
    if (err instanceof AbandonedError) return NextResponse.json({ error: err.message }, { status: 499 });
    if (err instanceof WritingError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[assist]", err instanceof Error ? err.name : "failed");
    return NextResponse.json({ error: "The writer had a problem. Nothing was changed." }, { status: 500 });
  }
}
