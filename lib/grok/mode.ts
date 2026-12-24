/**
 * lib/grok/mode.ts — who writes the words, and unrestricted lyrics.
 *
 * Local only is the default and never calls xAI. Grok hybrid uses an API key.
 * Grok subscription uses the local Grok Build CLI and does not use that key.
 * "service" is another company's API with the person's own key (lib/providers).
 * Unrestricted lyrics keep all of them off: a hosted model may refuse, and this app
 * does not add its own filter on the local writer.
 */
import { getSetting, setSetting } from "@/lib/settings/queries";

export const CONNECTION_MODES = ["local", "grok", "grok-subscription", "service"] as const;
export type ConnectionMode = (typeof CONNECTION_MODES)[number];
export type LyricsPolicy = "standard" | "unrestricted";

export function getConnectionMode(): ConnectionMode {
  const fromEnv = process.env.WAVESMITH_CONNECTION_MODE?.trim();
  const known = (value: string | null | undefined) => CONNECTION_MODES.find((mode) => mode === value);
  return known(fromEnv) ?? known(getSetting("connection_mode")) ?? "local";
}

export function getLyricsPolicy(): LyricsPolicy {
  return getSetting("lyrics_policy") === "unrestricted" ? "unrestricted" : "standard";
}

export function setConnectionMode(mode: ConnectionMode): void {
  setSetting("connection_mode", mode);
}

export function setLyricsPolicy(policy: LyricsPolicy): void {
  setSetting("lyrics_policy", policy);
}

/** API-key hybrid is selected AND unrestricted is off — the only case that may call xAI with a key. */
export function grokAllowed(): boolean {
  return getConnectionMode() === "grok" && getLyricsPolicy() !== "unrestricted";
}

/** Grok Build CLI is selected AND unrestricted is off. This does not use the API key. */
export function subscriptionAllowed(): boolean {
  return getConnectionMode() === "grok-subscription" && getLyricsPolicy() !== "unrestricted";
}

/** Another service is selected AND unrestricted is off. It never uses the xAI key or the Grok CLI. */
export function serviceAllowed(): boolean {
  return getConnectionMode() === "service" && getLyricsPolicy() !== "unrestricted";
}
