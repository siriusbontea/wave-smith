/**
 * PUT    /api/providers/secrets — save an API key  { name, value }
 * DELETE /api/providers/secrets — forget one        { name }
 *
 * Write-only by design: no route ever returns a key. GET /api/providers
 * reports only "present" and the last four characters.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { clearWriterStatusCache } from "@/lib/lyrics/serial";
import { SECRET_NAMES } from "@/lib/providers/catalog";
import { deleteSecret, describeSecrets, setSecret } from "@/lib/settings/secrets";

export const dynamic = "force-dynamic";

const PutSchema = z
  .object({
    name: z.enum(SECRET_NAMES),
    // Keys are single tokens; refuse whitespace and control characters so a
    // pasted paragraph is caught here rather than sent as a header.
    value: z.string().trim().min(8).max(400).regex(/^[\x21-\x7e]+$/, "That does not look like an API key"),
  })
  .strict();

const DeleteSchema = z.object({ name: z.enum(SECRET_NAMES) }).strict();

async function readBody(req: Request): Promise<unknown | undefined> {
  try {
    return (await req.json()) as unknown;
  } catch {
    return undefined;
  }
}

export async function PUT(req: Request) {
  const body = await readBody(req);
  if (body === undefined) return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  const parsed = PutSchema.safeParse(body);
  if (!parsed.success) {
    // Issues are listed without echoing the input back.
    return NextResponse.json(
      { error: "That does not look like an API key.", issues: parsed.error.issues.map((i) => ({ path: i.path, message: i.message })) },
      { status: 400 },
    );
  }
  setSecret(parsed.data.name, parsed.data.value);
  clearWriterStatusCache();
  return NextResponse.json({ ok: true, secrets: describeSecrets() });
}

export async function DELETE(req: Request) {
  const body = await readBody(req);
  if (body === undefined) return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  const parsed = DeleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  deleteSecret(parsed.data.name);
  clearWriterStatusCache();
  return NextResponse.json({ ok: true, secrets: describeSecrets() });
}
