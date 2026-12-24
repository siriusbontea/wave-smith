/**
 * lib/settings/app.ts — the app's own choices, typed.
 *
 * The settings table is plain key/value text (spec §5). This module is the one
 * place that knows which keys exist, what they default to and how to read a
 * stored value safely, so callers get a complete, valid AppSettings object and
 * never a stray string.
 *
 * Defaults keep the original behaviour: local lyric writer, local music
 * engine, model names from the environment.
 */
import { env } from "@/lib/env";
import {
  isApiPreset,
  isLyricsProvider,
  isMusicProvider,
  MUSIC_PROVIDER_INFO,
  type ApiPresetId,
  type LyricsProviderId,
  type MusicProviderId,
} from "@/lib/providers/catalog";
import { listSettings, setSetting } from "@/lib/settings/queries";

export interface AppSettings {
  lyricsProvider: LyricsProviderId;
  /** Ollama model tag for the local lyric writer. */
  lyricsLocalModel: string;
  lyricsApiPreset: ApiPresetId;
  /** Base URL for the "custom" preset only. */
  lyricsApiBaseUrl: string;
  /** Model name for the chosen API preset ("" until the person picks one). */
  lyricsApiModel: string;
  /** Model for the Grok CLI ("" = whatever the CLI defaults to). */
  grokCliModel: string;
  musicProvider: MusicProviderId;
  elevenLabsModel: string;
  lyriaModel: string;
  /** Language model the local music engine loads (ENGINE_NOTES §2). */
  engineLmModel: string;
}

const KEYS: Record<keyof AppSettings, string> = {
  lyricsProvider: "lyrics_provider",
  lyricsLocalModel: "lyrics_local_model",
  lyricsApiPreset: "lyrics_api_preset",
  lyricsApiBaseUrl: "lyrics_api_base_url",
  lyricsApiModel: "lyrics_api_model",
  grokCliModel: "grok_cli_model",
  musicProvider: "music_provider",
  elevenLabsModel: "music_elevenlabs_model",
  lyriaModel: "music_lyria_model",
  engineLmModel: "engine_lm_model",
};

export function defaultAppSettings(): AppSettings {
  return {
    lyricsProvider: "local",
    lyricsLocalModel: env.LYRICS_MODEL,
    lyricsApiPreset: "xai",
    lyricsApiBaseUrl: "",
    lyricsApiModel: "",
    grokCliModel: "",
    musicProvider: "local",
    elevenLabsModel: MUSIC_PROVIDER_INFO.elevenlabs.models[0]!,
    lyriaModel: MUSIC_PROVIDER_INFO.lyria.models[0]!,
    engineLmModel: env.ENGINE_INIT_LM_MODEL,
  };
}

export function getAppSettings(): AppSettings {
  const raw = listSettings();
  const out = defaultAppSettings();
  const text = (key: keyof AppSettings): string | null => {
    const v = raw[KEYS[key]];
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };

  const lp = text("lyricsProvider");
  if (isLyricsProvider(lp)) out.lyricsProvider = lp;
  const preset = text("lyricsApiPreset");
  if (isApiPreset(preset)) out.lyricsApiPreset = preset;
  const mp = text("musicProvider");
  if (isMusicProvider(mp)) out.musicProvider = mp;

  out.lyricsLocalModel = text("lyricsLocalModel") ?? out.lyricsLocalModel;
  out.lyricsApiBaseUrl = text("lyricsApiBaseUrl") ?? "";
  out.lyricsApiModel = text("lyricsApiModel") ?? "";
  out.grokCliModel = text("grokCliModel") ?? "";
  out.elevenLabsModel = text("elevenLabsModel") ?? out.elevenLabsModel;
  out.lyriaModel = text("lyriaModel") ?? out.lyriaModel;
  out.engineLmModel = text("engineLmModel") ?? out.engineLmModel;
  return out;
}

/** Store the given choices. Values are assumed validated by the route's schema. */
export function updateAppSettings(patch: Partial<AppSettings>): void {
  for (const [key, value] of Object.entries(patch) as Array<[keyof AppSettings, string]>) {
    if (value === undefined) continue;
    setSetting(KEYS[key], value);
  }
}
