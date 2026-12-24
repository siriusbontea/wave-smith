/**
 * lib/engine/index.ts — the engine on this computer: real, or mock by MOCK_ENGINE.
 * Whether a hosted engine is used instead is decided in lib/engine/choice.ts.
 *
 * The instance is cached on globalThis (same HMR-safety trick as lib/db) so the
 * mock's in-memory task state survives dev-mode module reloads — without this,
 * a mock generation could lose its task between two polls.
 */
import { env } from "@/lib/env";
import { AceStepClient } from "./acestep";
import { MockEngineClient } from "./mock";
import type { EngineClient } from "./types";

const globalForEngine = globalThis as unknown as {
  __wavesmithEngine?: EngineClient;
};

/** Loaded late, so that a broken database does not stop /api/health from answering. */
async function choosePlanningModel(): Promise<string> {
  return (await import("./planning-model")).planningModelToLoad();
}

export function getEngineClient(): EngineClient {
  if (!globalForEngine.__wavesmithEngine) {
    globalForEngine.__wavesmithEngine = env.MOCK_ENGINE
      ? new MockEngineClient()
      : new AceStepClient(undefined, choosePlanningModel);
  }
  return globalForEngine.__wavesmithEngine;
}

export * from "./types";
