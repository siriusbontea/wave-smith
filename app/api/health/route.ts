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
import { classifyRequest } from "@/lib/phone/access";
import { phoneGatewayListening } from "@/lib/phone/gateway";
import { INSTANCE_PROBE_HEADER } from "@/lib/phone/headers";
import { instanceMark } from "@/lib/phone/secret";
import { sql } from "drizzle-orm";
import { getEngineClient } from "@/lib/engine";
import { LOCAL_ENGINE_SUMMARY, needsLocalEngine } from "@/lib/engine/hosted-catalog";
import { readGrokApiKey } from "@/lib/grok/secrets";
import type { ConnectionMode } from "@/lib/grok/mode";
import { getLyricsClient } from "@/lib/lyrics";
import type { ServiceSummary } from "@/lib/providers/service";
import { env } from "@/lib/env";
import { engineInstalled } from "@/lib/engine/paths";
import { BASE_DIT_MODEL, baseModelOnDisk } from "@/lib/engine/base-model";
import { forPhone, readShortDisk } from "@/lib/setup/memory-room";
import { setupHint } from "@/lib/setup-hints";
import { runningBuild } from "@/lib/setup/running-build";
import { setupCommand } from "@/lib/setup/setup-command";
import { updateNotice, type UpdateNotice } from "@/lib/update/service";
import pkg from "@/package.json";

export const dynamic = "force-dynamic"; // health must never be statically cached

/** Lyrics availability probed at most every 30 s — keep /api/health snappy
 *  under the UI's 1 s job polling without hammering Ollama. */
let lyricsCache: { available: boolean; at: number } | null = null;

function updateState(): UpdateNotice | null {
  try {
    return updateNotice();
  } catch {
    // A broken settings table must not take down the readiness probe.
    return null;
  }
}

export async function GET(req?: Request) {
  let dbOk = false;
  try {
    // Importing lib/db opens the connection and applies migrations (idempotent).
    const { db } = await import("@/lib/db");
    db.run(sql`SELECT 1`);
    dbOk = true;
  } catch {
    dbOk = false;
  }

  let client = getEngineClient();
  let musicEngine = LOCAL_ENGINE_SUMMARY;
  if (dbOk) {
    try {
      const choice = await import("@/lib/engine/choice");
      client = choice.resolveEngine().engine;
      musicEngine = choice.summarizeMusicEngine();
    } catch {
      // A broken settings table must not take down the readiness probe.
    }
  }

  const engine = await client
    .health()
    .catch(() => ({
      state: "offline" as const,
      modelsInitialized: false,
      llmInitialized: false,
      loadedModel: null,
      loadedLmModel: null,
    }));

  if (!lyricsCache || Date.now() - lyricsCache.at > 30_000) {
    const available = await getLyricsClient()
      .available()
      .catch(() => false);
    lyricsCache = { available, at: Date.now() };
  }

  let lyricsModel = env.LYRICS_MODEL;
  let phoneOn = false;
  if (dbOk) {
    try {
      lyricsModel = (await import("@/lib/lyrics/writer-model")).writerModel();
    } catch {
      // Keep the default name.
    }
    try {
      const phone = await import("@/lib/phone/store");
      phoneOn = phone.phoneAccessEnabled();
    } catch {
      phoneOn = false;
    }
  }

  const grokKey = readGrokApiKey();
  let mode: ConnectionMode = "local";
  let service: ServiceSummary = { id: null, name: null, configured: false };
  let lyricsPolicy: "standard" | "unrestricted" = "standard";
  if (dbOk) {
    try {
      const prefs = await import("@/lib/grok/mode");
      mode = prefs.getConnectionMode();
      lyricsPolicy = prefs.getLyricsPolicy();
      service = (await import("@/lib/providers/service")).summarizeService();
    } catch {
      // A broken settings table must not take down the readiness probe.
    }
  }

  const onMac = req !== undefined && classifyRequest(req) === "mac";
  // Names the install folder, so only for the computer itself.
  const installer = onMac ? setupCommand() : null;
  const short = env.MOCK_ENGINE || musicEngine.id !== "local" ? null : readShortDisk(engine.modelsInitialized);
  const update = dbOk ? updateState() : null;
  const body = {
    app: "ok",
    db: dbOk ? "ok" : "error",
    mockEngine: env.MOCK_ENGINE,
    // Demo mode has nothing to install.
    engine: { ...engine, installed: env.MOCK_ENGINE || engineInstalled() },
    musicEngine,
    lyrics: { available: lyricsCache.available, model: lyricsModel },
    connection: {
      mode,
      lyricsPolicy,
      grokConfigured: grokKey.key != null,
      grokKeySource: grokKey.source,
      service,
    },
    extend: {
      model: BASE_DIT_MODEL,
      ready: musicEngine.id === "local" && (env.MOCK_ENGINE || baseModelOnDisk()),
      hint: musicEngine.id !== "local"
        ? needsLocalEngine("Making a song longer", musicEngine.id)
        : env.MOCK_ENGINE
          ? "Demo mode plays one short sample. Edits do not change that audio."
          : baseModelOnDisk()
            ? "Base weights are on disk. Extend loads them in place of turbo, then restores turbo."
            : setupHint(installer),
    },
    // Only for songs made here. Demo mode loads no engine.
    shortDisk: onMac ? short : forPhone(short),
    setupCommand: installer,
    // A phone is told neither the version nor that there is a newer one, only that Wavesmith is
    // about to be away. `build` is for `wavesmith start`, which compares it with the build on the disk.
    ...(onMac ? { version: pkg.version, build: runningBuild(), update } : { update: update?.running ? { mark: null, running: true } : null }),
    phone: { enabled: phoneOn, listening: phoneOn && phoneGatewayListening() },
    timestamp: Date.now(),
  };
  const res = NextResponse.json(body);
  if (
    req &&
    req.headers.get(INSTANCE_PROBE_HEADER) === "1" &&
    classifyRequest(req) === "phone"
  ) {
    res.headers.set("x-wavesmith-instance", instanceMark());
  }
  return res;
}
