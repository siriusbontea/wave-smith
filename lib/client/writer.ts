/**
 * lib/client/writer.ts — who would write the words right now, for the labels on
 * Create and on the song page. The server decides for itself (lib/grok/mode.ts).
 */
import type { HealthView } from "./api";

export interface WriterView {
  /** A hosted writer's name, or null for the local one. */
  hosted: string | null;
  /** Somebody can be asked. The buttons are hidden otherwise. */
  available: boolean;
}

export function currentWriter(health: HealthView | undefined): WriterView {
  const connection = health?.connection;
  const service = connection?.service;
  let hosted: string | null = null;
  if (connection && connection.lyricsPolicy !== "unrestricted") {
    if (connection.mode === "grok-subscription" || (connection.mode === "grok" && connection.grokConfigured)) {
      hosted = "Grok";
    } else if (connection.mode === "service" && service?.configured) {
      hosted = service.name;
    }
  }
  return { hosted, available: hosted !== null || (health?.lyrics.available ?? false) };
}
