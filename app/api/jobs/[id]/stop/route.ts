/**
 * POST /api/jobs/:id/stop — end a forge with a hosted engine, waiting or
 * running. Songs that were finished stay. Local jobs answer 409. A paired phone
 * may stop a forge, as it may start one.
 */
import { NextResponse } from "next/server";
import { getQueue } from "@/lib/queue";

export const dynamic = "force-dynamic";

const REFUSED = {
  missing: { status: 404, error: "This job is no longer there." },
  finished: { status: 409, error: "It had already finished." },
  local: { status: 409, error: "Only songs made by a hosted music engine can be stopped." },
} as const;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const outcome = getQueue().stop(id);
  if (outcome === "stopping") return NextResponse.json({ stopping: id }, { status: 202 });
  const { status, error } = REFUSED[outcome];
  return NextResponse.json({ error }, { status });
}
