/**
 * lib/setup/computer-only.ts — the hardware and model routes are for the
 * computer. A paired phone uses the engine but may not change it (docs/PHONE.md),
 * and a download of several GB is such a change.
 */
import { NextResponse } from "next/server";
import { authorizeWrite, classifyRequest, rejectedResponse } from "@/lib/phone/access";

const MODELS = "Change this on the computer. A phone cannot see or change its models.";

export function refuseUnlessComputer(req: Request, toPhone = MODELS): NextResponse | null {
  const kind = classifyRequest(req);
  const rejected = rejectedResponse(kind);
  if (rejected) return rejected;
  const write = authorizeWrite(req, kind);
  if (!write.ok) return NextResponse.json({ error: write.error }, { status: write.status });
  return kind === "phone"
    ? NextResponse.json({ error: toPhone }, { status: 403 })
    : null;
}
