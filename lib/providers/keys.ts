/**
 * lib/providers/keys.ts — where the lyric services' and the hosted music
 * engines' keys live.
 *
 * Same rule as the xAI key (lib/grok/secrets.ts): the environment first, then
 * one 0600 file per service under DATA_DIR. A key is never written to SQLite,
 * logs, or an API response. The browser gets `describeServiceKey` only.
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";
import { HOSTED_ENGINES } from "@/lib/engine/hosted-catalog";
import { LYRIC_SERVICES, type ServiceId } from "./catalog";

/** Google Lyria has no entry of its own: it uses the Gemini key. */
export type KeyId = ServiceId | "elevenlabs";

const KEY_PLACES: Record<KeyId, { keyEnv: string; keyFile: string }> = {
  ...LYRIC_SERVICES,
  elevenlabs: { keyEnv: HOSTED_ENGINES.elevenlabs.keyEnv, keyFile: "elevenlabs-api-key" },
};

export type ServiceKeySource = "env" | "file" | "none";

/** Printable ASCII, no spaces: what an Authorization header can carry. */
export const KEY_PATTERN = /^[\x21-\x7e]+$/;

export function serviceKeyPath(id: KeyId): string {
  return path.join(/*turbopackIgnore: true*/ env.dataDir, KEY_PLACES[id].keyFile);
}

export function readServiceKey(id: KeyId): { key: string | null; source: ServiceKeySource } {
  const fromEnv = process.env[KEY_PLACES[id].keyEnv]?.trim();
  if (fromEnv) return { key: fromEnv, source: "env" };
  const saved = readKeyFile(id);
  return saved ? { key: saved, source: "file" } : { key: null, source: "none" };
}

function readKeyFile(id: KeyId): string | null {
  try {
    return fs.readFileSync(/*turbopackIgnore: true*/ serviceKeyPath(id), "utf8").trim() || null;
  } catch {
    // No file, or one we cannot read: no key.
    return null;
  }
}

export function saveServiceKey(id: KeyId, key: string): void {
  const file = serviceKeyPath(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // A new 0600 file renamed into place: the key is never readable by others,
  // even for a moment and even if the old file had wider permissions.
  const next = `${file}.${process.pid}.tmp`;
  fs.rmSync(next, { force: true });
  try {
    fs.writeFileSync(next, `${key.trim()}\n`, { mode: 0o600, flag: "wx" });
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(next, { force: true });
  }
}

export function clearServiceKey(id: KeyId): void {
  fs.rmSync(serviceKeyPath(id), { force: true });
}

/** A long key can spare its last four characters. A short one shows nothing. */
function lastFour(key: string | null): string | null {
  return key && key.length >= 12 ? key.slice(-4) : null;
}

export interface ServiceKeyDetails {
  /** Which key would be used. */
  source: ServiceKeySource;
  lastFour: string | null;
  /** The file in the data folder, also when an environment key is used instead. */
  saved: { lastFour: string | null } | null;
}

/** Safe to show on the computer. */
export function describeServiceKey(id: KeyId): ServiceKeyDetails {
  const { key, source } = readServiceKey(id);
  const saved = readKeyFile(id);
  return { source, lastFour: lastFour(key), saved: saved ? { lastFour: lastFour(saved) } : null };
}
