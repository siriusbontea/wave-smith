/**
 * GET /api/health — the app's readiness endpoint.
 *
 * Drives the persistent status banner (spec §9.1) and is the readiness probe
 * for the future Tauri wrap (spec §14). Reports the app itself, the SQLite
 * database, the engine's three-state health (via the EngineClient seam — the
 * mock reports ready without network), and lyrics-LLM availability. Never
 * throws: a broken engine or db is a reported state, not a 500.
 */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getEngineClient } from "@/lib/engine";
import { cachedWriterStatus } from "@/lib/lyrics/serial";
import { env } from "@/lib/env";
import pkg from "@/package.json";

export const dynamic = "force-dynamic"; // health must never be statically cached

export async function GET() {
  let dbOk = false;
  try {
    // Importing lib/db opens the connection and applies migrations (idempotent).
    const { db } = await import("@/lib/db");
    db.run(sql`SELECT 1`);
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const engine = await getEngineClient()
    .health()
    .catch(() => ({
      state: "offline" as const,
      modelsInitialized: false,
      llmInitialized: false,
      loadedModel: null,
      loadedLmModel: null,
    }));

  // Probed at most every 30 s (lib/lyrics/serial.ts) — keeps /api/health
  // snappy under the UI's polling without hammering Ollama or the Grok app.
  const lyrics = await cachedWriterStatus().catch(() => ({
    provider: "local" as const,
    available: false,
    reason: "Could not check the lyric writer.",
    model: null,
  }));

  return NextResponse.json({
    app: "ok",
    version: pkg.version,
    db: dbOk ? "ok" : "error",
    mockEngine: env.MOCK_ENGINE,
    engine,
    lyrics: {
      available: lyrics.available,
      model: lyrics.model ?? "",
      provider: lyrics.provider,
      reason: lyrics.reason,
    },
    timestamp: Date.now(),
  });
}
