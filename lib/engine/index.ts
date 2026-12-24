/**
 * lib/engine/index.ts — EngineClient factory.
 *
 *   MOCK_ENGINE=1            → MockEngineClient (tests, demo mode), always.
 *   Settings: music engine   → the local ACE-Step engine (default), or an
 *                              optional hosted engine with the person's key.
 *
 * Instances are cached on globalThis (same HMR-safety trick as lib/db) so
 * in-memory task state — the mock's, and a hosted engine's takes in progress —
 * survives dev-mode module reloads and is shared by the queue and the routes.
 * The choice is read on every call, so switching engines in Settings applies
 * to the next forge; a job already running keeps the engine it started with
 * (lib/queue resolves the engine once per job).
 */
import { env } from "@/lib/env";
import { getAppSettings } from "@/lib/settings/app";
import { AceStepClient } from "./acestep";
import { ElevenLabsEngine } from "./elevenlabs";
import { LyriaEngine } from "./lyria";
import { MockEngineClient } from "./mock";
import type { EngineClient } from "./types";

const globalForEngine = globalThis as unknown as {
  __wavesmithEngines?: Map<string, EngineClient>;
};

function cached(key: string, make: () => EngineClient): EngineClient {
  const cache = (globalForEngine.__wavesmithEngines ??= new Map());
  let client = cache.get(key);
  if (!client) {
    client = make();
    cache.set(key, client);
  }
  return client;
}

export function getEngineClient(): EngineClient {
  if (env.MOCK_ENGINE) return cached("mock", () => new MockEngineClient());
  const settings = getAppSettings();
  switch (settings.musicProvider) {
    case "elevenlabs":
      return cached(`elevenlabs:${settings.elevenLabsModel}`, () => new ElevenLabsEngine(settings.elevenLabsModel));
    case "lyria":
      return cached(`lyria:${settings.lyriaModel}`, () => new LyriaEngine(settings.lyriaModel));
    case "local":
      return cached("local", () => new AceStepClient());
  }
}

export * from "./types";
