/**
 * POST /api/providers/test — send ONE small real request through the chosen
 * lyric writer and report what came back. This is the only provider route
 * that can cost money or plan usage, and the button that calls it says so.
 */
import { NextResponse } from "next/server";
import { getLyricsClient } from "@/lib/lyrics";
import { clearWriterStatusCache, runSerial } from "@/lib/lyrics/serial";

export const dynamic = "force-dynamic";

export async function POST() {
  clearWriterStatusCache();
  const client = getLyricsClient();
  const status = await client.status();
  if (!status.available) {
    return NextResponse.json({ ok: false, error: status.reason ?? "The lyric writer is not ready." }, { status: 503 });
  }
  const started = Date.now();
  try {
    const titles = await runSerial(() =>
      client.suggestTitles({ prompt: "a quiet song about the first light of morning" }),
    );
    return NextResponse.json({
      ok: true,
      provider: status.provider,
      model: status.model,
      seconds: (Date.now() - started) / 1000,
      sample: titles.slice(0, 3),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "The test request failed." },
      { status: 502 },
    );
  }
}
