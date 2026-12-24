/**
 * lib/providers/catalog.ts — every lyric writer and music engine Wavesmith can
 * use, described once (client + server safe: no secrets, no Node imports).
 *
 * Local is the default and the only choice that works offline with nothing
 * leaving the computer. Everything else is opt-in, uses the person's OWN
 * account, and is described honestly here: what gets sent, who applies content
 * rules, and where those rules are published. Wavesmith adds no filter of its
 * own on any path (AGENTS.md invariant 6).
 *
 * Addresses and model names below were read from each provider's published
 * documentation on 2026-12-22 (sources in docs/PROVIDERS.md). Model lists are
 * fetched live from the provider wherever one is offered, so only defaults
 * that the documentation names are written down here.
 */

// ── Lyric writers ───────────────────────────────────────────────────────────

export const LYRICS_PROVIDERS = ["local", "grok-cli", "api", "off"] as const;
export type LyricsProviderId = (typeof LYRICS_PROVIDERS)[number];

export const API_PRESETS = ["xai", "openai", "gemini", "openrouter", "custom"] as const;
export type ApiPresetId = (typeof API_PRESETS)[number];

export interface ApiPreset {
  id: ApiPresetId;
  label: string;
  /** OpenAI-compatible base URL ("" for custom — the user supplies it). */
  baseUrl: string;
  /** Which stored key this preset uses. */
  secret: SecretName;
  /** Where the person creates a key. */
  keyUrl: string | null;
  /** The provider's published content rules. */
  policyUrl: string | null;
  /** One honest sentence about content rules, shown beside the choice. */
  rules: string;
}

export const SECRET_NAMES = ["xai", "openai", "gemini", "openrouter", "custom", "elevenlabs"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Environment variable honoured for each key when none is saved in the app. */
export const SECRET_ENV: Record<SecretName, string> = {
  xai: "XAI_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  custom: "LYRICS_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
};

const SERVICE_RULES =
  "This service applies its own content rules and may refuse or soften a request. Wavesmith adds no filter of its own.";

export const API_PRESET_INFO: Record<ApiPresetId, ApiPreset> = {
  xai: {
    id: "xai",
    label: "xAI (Grok)",
    baseUrl: "https://api.grok.com/v1",
    secret: "xai",
    keyUrl: "https://console.x.ai",
    policyUrl: "https://x.ai/legal/acceptable-use-policy",
    rules: SERVICE_RULES,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    secret: "openai",
    keyUrl: "https://platform.openai.com/api-keys",
    policyUrl: "https://openai.com/policies/usage-policies/",
    rules: SERVICE_RULES,
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    secret: "gemini",
    keyUrl: "https://aistudio.google.com/apikey",
    policyUrl: "https://policies.google.com/terms/generative-ai/use-policy",
    rules:
      "Google's policy prohibits sexually explicit content, so explicit lyrics are likely to be refused. Wavesmith adds no filter of its own.",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    secret: "openrouter",
    keyUrl: "https://openrouter.ai/keys",
    policyUrl: "https://openrouter.ai/terms",
    rules:
      "Content rules depend on the model you pick — each model's own provider sets them. Wavesmith adds no filter of its own.",
  },
  custom: {
    id: "custom",
    label: "Another OpenAI-compatible server",
    baseUrl: "",
    secret: "custom",
    keyUrl: null,
    policyUrl: null,
    rules:
      "Content rules are whatever that server applies. If it runs on this computer (LM Studio, llama.cpp and similar), nothing leaves it.",
  },
};

export interface LyricsProviderInfo {
  id: LyricsProviderId;
  label: string;
  summary: string;
  /** What leaves the computer. */
  sends: string;
  rules: string;
  policyUrl: string | null;
}

export const LYRICS_PROVIDER_INFO: Record<LyricsProviderId, LyricsProviderInfo> = {
  local: {
    id: "local",
    label: "On this computer",
    summary: "A writing model that runs here through Ollama. Free, private, works offline.",
    sends: "Nothing leaves this computer.",
    rules:
      "No service is involved, so there are no service rules. How freely it writes depends on the model you choose.",
    policyUrl: null,
  },
  "grok-cli": {
    id: "grok-cli",
    label: "Grok subscription",
    summary:
      "Uses the Grok command-line app you are already signed in to, so requests count against your Grok plan instead of a pay-per-use key.",
    sends: "Your song description and any lyrics you ask it to work on are sent to xAI.",
    rules: SERVICE_RULES,
    policyUrl: "https://x.ai/legal/acceptable-use-policy",
  },
  api: {
    id: "api",
    label: "API key",
    summary: "Pay-per-use access with your own key from xAI, OpenAI, Google, OpenRouter or a compatible server.",
    sends: "Your song description and any lyrics you ask it to work on are sent to the service you choose.",
    rules: SERVICE_RULES,
    policyUrl: null,
  },
  off: {
    id: "off",
    label: "Off",
    summary: "No lyric writer. The music engine can still write its own lyrics when you leave the lyrics box empty.",
    sends: "Nothing leaves this computer.",
    rules: "Not applicable.",
    policyUrl: null,
  },
};

// ── Music engines ───────────────────────────────────────────────────────────

export const MUSIC_PROVIDERS = ["local", "elevenlabs", "lyria"] as const;
export type MusicProviderId = (typeof MUSIC_PROVIDERS)[number];

export interface MusicProviderInfo {
  id: MusicProviderId;
  label: string;
  summary: string;
  sends: string;
  rules: string;
  policyUrl: string | null;
  pricingUrl: string | null;
  keyUrl: string | null;
  secret: SecretName | null;
  /** Model names the provider's documentation lists; first is the default. */
  models: readonly string[];
  /** What the Create page can and cannot control with this engine. */
  limits: string;
}

export const MUSIC_PROVIDER_INFO: Record<MusicProviderId, MusicProviderInfo> = {
  local: {
    id: "local",
    label: "On this computer",
    summary: "ACE-Step runs here. Free, private, works offline, no limits on what you make.",
    sends: "Nothing leaves this computer.",
    rules: "No service is involved. Lyrics go to the engine exactly as written.",
    policyUrl: null,
    pricingUrl: null,
    keyUrl: null,
    secret: null,
    models: [],
    limits: "Everything on the Create page applies.",
  },
  elevenlabs: {
    id: "elevenlabs",
    label: "ElevenLabs Music",
    summary: "Songs are made on ElevenLabs' servers with your own paid ElevenLabs account.",
    sends: "Your song description and lyrics are sent to ElevenLabs.",
    rules:
      "ElevenLabs does not allow artist, songwriter, song, album, publisher or label names, or recognisable existing lyrics, in a request. It may reject a request and suggest different wording.",
    policyUrl: "https://elevenlabs.io/music-terms",
    pricingUrl: "https://elevenlabs.io/pricing",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    secret: "elevenlabs",
    models: ["music_v2_5", "music_v2"],
    limits: "Tempo, key, time signature and seed are not sent. Each take is a separate paid request.",
  },
  lyria: {
    id: "lyria",
    label: "Google Lyria",
    summary: "Songs are made on Google's servers with your own Gemini API key (paid tier).",
    sends: "Your song description and lyrics are sent to Google.",
    rules:
      "Google may block requests that imitate a specific artist or an existing song, or that contain existing lyrics. Every file carries an inaudible SynthID watermark and C2PA metadata.",
    policyUrl: "https://policies.google.com/terms/generative-ai/use-policy",
    pricingUrl: "https://aistudio.google.com/docs/pricing",
    keyUrl: "https://aistudio.google.com/apikey",
    secret: "gemini",
    models: ["lyria-4", "lyria-3.5"],
    limits:
      "Length is a request in words, not a guarantee. Tempo, key, time signature and seed are not sent. Each take is a separate paid request.",
  },
};

export function isLyricsProvider(v: unknown): v is LyricsProviderId {
  return typeof v === "string" && (LYRICS_PROVIDERS as readonly string[]).includes(v);
}
export function isApiPreset(v: unknown): v is ApiPresetId {
  return typeof v === "string" && (API_PRESETS as readonly string[]).includes(v);
}
export function isMusicProvider(v: unknown): v is MusicProviderId {
  return typeof v === "string" && (MUSIC_PROVIDERS as readonly string[]).includes(v);
}
export function isSecretName(v: unknown): v is SecretName {
  return typeof v === "string" && (SECRET_NAMES as readonly string[]).includes(v);
}
