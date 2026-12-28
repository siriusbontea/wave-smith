/**
 * POST /api/update/check — asks the site that this copy came from whether there is a newer version.
 * The answer is part of GET /api/update, also one that did not get through.
 */
import { NextResponse } from "next/server";
import { refuseUpdateRequest } from "@/lib/update/request";
import { checkForUpdates, describeUpdate, updateUnderWay } from "@/lib/update/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const refused = await refuseUpdateRequest(req);
  if (refused) return refused;
  if (updateUnderWay()) return NextResponse.json({ error: "Wavesmith is being updated already." }, { status: 409 });
  await checkForUpdates();
  return NextResponse.json(describeUpdate());
}
