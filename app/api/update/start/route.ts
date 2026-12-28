/**
 * POST /api/update/start — starts `wavesmith update`, which stops this app and starts it again.
 * It answers when the command has decided to go on, or with why it does not, as a name and the command's own words. How it went is
 * then in GET /api/update of the app that comes back.
 */
import { NextResponse } from "next/server";
import { refuseUpdateRequest } from "@/lib/update/request";
import { startUpdate } from "@/lib/update/service";
import { refusalWords } from "@/lib/update/words";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const refused = await refuseUpdateRequest(req);
  if (refused) return refused;
  const refusal = await startUpdate();
  if (refusal === null) return NextResponse.json({ started: true }, { status: 202 });
  return NextResponse.json({ error: refusalWords(refusal).plain.join(" "), refusal }, { status: 409 });
}
