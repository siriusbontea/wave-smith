/** lib/update/request.ts — what the two writes under /api/update have in common: the computer only, and an empty body. */
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuseUnlessComputer } from "@/lib/setup/computer-only";

export const NOT_FROM_A_PHONE = "Update Wavesmith on the computer. A phone cannot do that.";

const Nothing = z.object({}).strict();

/** Why the request is refused, or null. */
export async function refuseUpdateRequest(req: Request): Promise<NextResponse | null> {
  const denied = refuseUnlessComputer(req, NOT_FROM_A_PHONE);
  if (denied) return denied;
  const parsed = Nothing.safeParse(await req.json().catch(() => undefined));
  return parsed.success ? null : NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
}
