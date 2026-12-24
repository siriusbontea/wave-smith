/**
 * lib/engine/choice.ts — which music engine makes the next song.
 *
 * "This computer" unless the person chose a hosted engine in Settings. A key
 * that merely exists never selects one, and an unknown value means this
 * computer. MOCK_ENGINE=1 always wins, so demo mode and the tests cannot reach
 * a paid service. Nothing here contacts a service.
 */
import { env } from "@/lib/env";
import { describeServiceKey, readServiceKey, type ServiceKeyDetails } from "@/lib/providers/keys";
import { getSetting, setSetting } from "@/lib/settings/queries";
import { ElevenLabsEngine } from "./elevenlabs";
import {
  HOSTED_ENGINE_IDS,
  HOSTED_ENGINES,
  isHostedEngineId,
  LOCAL_ENGINE_SUMMARY,
  type HostedEngineId,
  type MusicEngine,
  type MusicEngineSummary,
} from "./hosted-catalog";
import { missingKey, type HostedEngine } from "./hosted";
import { getEngineClient } from "./index";
import { LyriaEngine } from "./lyria";
import type { EngineClient } from "./types";

const CHOICE = "music_engine";

/** What Settings has selected, also in demo mode. */
export function getMusicEngine(): MusicEngine {
  const stored = getSetting(CHOICE);
  return isHostedEngineId(stored) ? stored : "local";
}

/** Moving away from a hosted engine also ends its running forge after the current take. */
export function setMusicEngine(engine: MusicEngine): void {
  const before = getMusicEngine();
  setSetting(CHOICE, engine);
  if (before !== "local" && before !== engine) globalForHosted.__wavesmithHosted?.[before].stopAsking();
}

/** The hosted engine a new song would go to, or null for the engine on this computer. */
export function hostedEngineInUse(): HostedEngineId | null {
  const chosen = getMusicEngine();
  return env.MOCK_ENGINE || chosen === "local" ? null : chosen;
}

const globalForHosted = globalThis as unknown as {
  __wavesmithHosted?: Record<HostedEngineId, HostedEngine>;
};

/** Cached like the local client: a running request must survive a dev-mode reload. */
function hostedClient(id: HostedEngineId): HostedEngine {
  globalForHosted.__wavesmithHosted ??= { elevenlabs: new ElevenLabsEngine(), lyria: new LyriaEngine() };
  return globalForHosted.__wavesmithHosted[id];
}

/** The engine that would make a song now. The queue asks once, when a job starts. */
export function resolveEngine(): { engine: EngineClient; hosted: HostedEngineId | null } {
  const hosted = hostedEngineInUse();
  return { engine: hosted ? hostedClient(hosted) : getEngineClient(), hosted };
}

function hostedProblem(id: HostedEngineId): string | null {
  return readServiceKey(HOSTED_ENGINES[id].keyId).key ? null : missingKey(id);
}

export function summarizeMusicEngine(): MusicEngineSummary {
  const id = hostedEngineInUse();
  if (!id) return LOCAL_ENGINE_SUMMARY;
  const { name, company } = HOSTED_ENGINES[id];
  return { id, name, company, problem: hostedProblem(id) };
}

export interface MusicEngineDetails extends MusicEngineSummary {
  /** The menu's value. Demo mode can differ from `id`, which is what makes the song. */
  selected: MusicEngine;
  keys: Record<HostedEngineId, ServiceKeyDetails>;
}

/** For Settings on the computer. A phone gets the summary. */
export function describeMusicEngine(): MusicEngineDetails {
  const keys = {} as MusicEngineDetails["keys"];
  for (const id of HOSTED_ENGINE_IDS) keys[id] = describeServiceKey(HOSTED_ENGINES[id].keyId);
  return { ...summarizeMusicEngine(), selected: getMusicEngine(), keys };
}
