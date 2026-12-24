/**
 * lib/writer/index.ts — build the writer the person chose in Settings.
 *
 * Built fresh on each call: the objects are tiny, and reading the choice (and
 * the key) at call time means a change in Settings takes effect on the very
 * next request with nothing to invalidate.
 */
import { API_PRESET_INFO } from "@/lib/providers/catalog";
import { getAppSettings, type AppSettings } from "@/lib/settings/app";
import { getSecret } from "@/lib/settings/secrets";
import { GrokCliWriter } from "./grok-cli";
import { OffWriter } from "./off";
import { OllamaWriter } from "./ollama";
import { OpenAiCompatWriter, type OpenAiCompatConfig } from "./openai-compat";
import type { TextWriter } from "./types";

/** Connection details for the API preset in the given settings. */
export function apiWriterConfig(settings: AppSettings): OpenAiCompatConfig {
  const preset = API_PRESET_INFO[settings.lyricsApiPreset];
  const custom = preset.id === "custom";
  return {
    label: custom ? "Your server" : preset.label,
    baseUrl: custom ? settings.lyricsApiBaseUrl : preset.baseUrl,
    model: settings.lyricsApiModel,
    apiKey: getSecret(preset.secret),
    // A server the person runs themselves usually has no key at all.
    keyRequired: !custom,
  };
}

export function buildWriter(settings: AppSettings = getAppSettings()): TextWriter {
  switch (settings.lyricsProvider) {
    case "grok-cli":
      return new GrokCliWriter(settings.grokCliModel);
    case "api":
      return new OpenAiCompatWriter(apiWriterConfig(settings));
    case "off":
      return new OffWriter();
    case "local":
      return new OllamaWriter(settings.lyricsLocalModel);
  }
}

export * from "./types";
