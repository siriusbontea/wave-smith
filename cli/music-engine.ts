/**
 * cli/music-engine.ts — is a hosted music engine selected in Settings?
 *
 * Reads the setting and whether a key exists, so start and doctor do not call
 * the models on this computer required when they are not. It opens the library
 * file read-only, and never returns or prints a key.
 */
import type DatabaseClass from "better-sqlite3";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { childEnv, type EnvText } from "./envfile.ts";

export interface HostedChoice {
  name: string;
  keyEnv: string;
  hasKey: boolean;
}

/** The same names as lib/engine/hosted-catalog.ts, which this command cannot import. A test compares them. */
export const CLI_HOSTED_ENGINES: Record<string, { name: string; keyEnv: string; keyFile: string }> = {
  elevenlabs: { name: "ElevenLabs Music", keyEnv: "ELEVENLABS_API_KEY", keyFile: "elevenlabs-api-key" },
  lyria: { name: "Google Lyria", keyEnv: "GEMINI_API_KEY", keyFile: "gemini-api-key" },
};

function selected(dbPath: string): string | null {
  if (!fs.existsSync(dbPath)) return null;
  let db: DatabaseClass.Database | null = null;
  try {
    // Only here: stop and update must run when an update was cut short and the packages are gone.
    const Database = createRequire(import.meta.url)("better-sqlite3") as typeof DatabaseClass;
    db = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 2000 });
    const row = db.prepare("SELECT value FROM settings WHERE key = 'music_engine'").get() as { value?: unknown } | undefined;
    return typeof row?.value === "string" ? row.value : null;
  } catch {
    // No settings table yet, a file that cannot be read, or no packages: the default engine.
    return null;
  } finally {
    db?.close();
  }
}

/** Null when songs are made on this computer, and in demo mode. */
export function readHostedChoice(
  root: string,
  processEnv: Record<string, string | undefined>,
  envText: EnvText,
): HostedChoice | null {
  const env = childEnv(envText, processEnv);
  if (env.MOCK_ENGINE === "1" || env.MOCK_ENGINE?.toLowerCase() === "true") return null;
  const dataDir = path.resolve(root, env.DATA_DIR || "data");
  const id = selected(path.join(dataDir, "wavesmith.db"));
  const engine = id !== null && Object.hasOwn(CLI_HOSTED_ENGINES, id) ? CLI_HOSTED_ENGINES[id] : undefined;
  if (!engine) return null;
  let hasKey = Boolean(env[engine.keyEnv]?.trim());
  try {
    hasKey ||= fs.readFileSync(path.join(dataDir, engine.keyFile), "utf8").trim() !== "";
  } catch {
    // No saved key.
  }
  return { name: engine.name, keyEnv: engine.keyEnv, hasKey };
}
