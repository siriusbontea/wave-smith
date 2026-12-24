/**
 * lib/settings/secrets.ts — API keys the person has given Wavesmith.
 *
 * Kept in their own file (DATA_DIR/secrets.json, readable by the owner only)
 * rather than in the settings table, so that a key can never ride along in a
 * library export, a database copy or a settings response. The app's API only
 * ever reports whether a key is present and its last four characters.
 *
 * A key saved here wins; otherwise the matching environment variable is used
 * (see SECRET_ENV), which suits people who already keep keys in their shell.
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";
import { SECRET_ENV, SECRET_NAMES, type SecretName } from "@/lib/providers/catalog";

function secretsPath(): string {
  return path.join(env.dataDir, "secrets.json");
}

function readAll(): Partial<Record<SecretName, string>> {
  try {
    const raw = JSON.parse(fs.readFileSync(secretsPath(), "utf8")) as Record<string, unknown>;
    const out: Partial<Record<SecretName, string>> = {};
    for (const name of SECRET_NAMES) {
      const v = raw[name];
      if (typeof v === "string" && v.trim()) out[name] = v.trim();
    }
    return out;
  } catch {
    return {}; // missing or unreadable file means "no keys saved"
  }
}

function writeAll(all: Partial<Record<SecretName, string>>): void {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const file = secretsPath();
  const tmp = `${file}.tmp-${process.pid}`;
  // Owner read/write only, set at creation so the key is never briefly
  // world-readable; renamed into place so a crash cannot leave half a file.
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

/** The key to use for a provider, or null. Never send this to the browser. */
export function getSecret(name: SecretName): string | null {
  const saved = readAll()[name];
  if (saved) return saved;
  const fromEnv = process.env[SECRET_ENV[name]];
  return fromEnv && fromEnv.trim() ? fromEnv.trim() : null;
}

export function setSecret(name: SecretName, value: string): void {
  const all = readAll();
  all[name] = value.trim();
  writeAll(all);
}

export function deleteSecret(name: SecretName): void {
  const all = readAll();
  delete all[name];
  writeAll(all);
}

export interface SecretStatus {
  set: boolean;
  /** Where the key in use comes from. */
  source: "app" | "environment" | null;
  /** Last four characters, so the person can tell keys apart. */
  hint: string | null;
}

/** Browser-safe description of every key. */
export function describeSecrets(): Record<SecretName, SecretStatus> {
  const saved = readAll();
  const out = {} as Record<SecretName, SecretStatus>;
  for (const name of SECRET_NAMES) {
    const fromEnv = process.env[SECRET_ENV[name]]?.trim() || null;
    const value = saved[name] ?? fromEnv;
    out[name] = {
      set: Boolean(value),
      source: saved[name] ? "app" : fromEnv ? "environment" : null,
      hint: value && value.length >= 12 ? `…${value.slice(-4)}` : value ? "…" : null,
    };
  }
  return out;
}
