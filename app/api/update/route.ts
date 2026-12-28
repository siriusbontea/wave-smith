/**
 * GET /api/update — which version runs, what was answered last, how the last update went, and
 * whether one can be started now (lib/update/service.ts). It asks nobody.
 *
 * For the computer only, as the two routes below it: a paired phone is not told the version.
 */
import { NextResponse } from "next/server";
import { refuseUnlessComputer } from "@/lib/setup/computer-only";
import { describeUpdate } from "@/lib/update/service";
import { NOT_FROM_A_PHONE } from "@/lib/update/request";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return refuseUnlessComputer(req, NOT_FROM_A_PHONE) ?? NextResponse.json(describeUpdate());
}
