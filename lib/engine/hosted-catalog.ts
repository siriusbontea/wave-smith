/**
 * lib/engine/hosted-catalog.ts — the hosted music engines, described once.
 *
 * No secrets and no Node imports, so Settings, the library and the server read
 * the same names and links. Where each fact came from is in docs/PROVIDERS.md.
 */

export const HOSTED_ENGINE_IDS = ["elevenlabs", "lyria"] as const;
export type HostedEngineId = (typeof HOSTED_ENGINE_IDS)[number];

export const MUSIC_ENGINES = ["local", ...HOSTED_ENGINE_IDS] as const;
export type MusicEngine = (typeof MUSIC_ENGINES)[number];

/** Where the key is kept. Google Lyria uses the Gemini key that lyrics can use too. */
export type HostedKeyId = "elevenlabs" | "gemini";

export interface HostedEngine {
  /** The choice in Settings, and the name in sentences. */
  name: string;
  /** Who receives the words. */
  company: string;
  /** Sent with each request and recorded on each song. */
  model: string;
  keyId: HostedKeyId;
  keyLabel: string;
  keyEnv: string;
  keyUrl: string;
  /** What the account needs, as the provider states it. */
  account: string;
  /** What this engine does with length, seed, tempo and key. */
  differences: string;
  rules: string;
  rulesUrl: string;
}

export const HOSTED_ENGINES: Record<HostedEngineId, HostedEngine> = {
  elevenlabs: {
    name: "ElevenLabs Music",
    company: "ElevenLabs",
    model: "music_v2_5",
    keyId: "elevenlabs",
    keyLabel: "ElevenLabs API key",
    keyEnv: "ELEVENLABS_API_KEY",
    keyUrl: "https://elevenlabs.io/app/api/api-keys",
    account: "ElevenLabs offers its music API to paid accounts only.",
    differences:
      "Tempo, key and time signature are asked for in words, so the song may not follow them. The seed is not used. With your own lyrics, one section is at most two minutes long.",
    rules:
      "ElevenLabs applies its own content rules and may refuse a request. They do not allow artist names, song titles or a substantial part of an existing song's lyrics. Wavesmith adds no filter of its own.",
    rulesUrl: "https://elevenlabs.io/music-terms",
  },
  lyria: {
    name: "Google Lyria",
    company: "Google",
    model: "lyria-4",
    keyId: "gemini",
    keyLabel: "Google Gemini API key",
    keyEnv: "GEMINI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    account: "Google offers this model on the paid tier only.",
    differences:
      "Length, tempo, key and time signature are asked for in words, so the song may not follow them. Google says songs run from about 45 seconds to 5 minutes. The seed is not used. Google puts an inaudible watermark in the audio.",
    rules:
      "Google applies its own content rules and may refuse a request. They prohibit sexually explicit content, so explicit lyrics are likely to be refused. Wavesmith adds no filter of its own.",
    rulesUrl: "https://policies.google.com/terms/generative-ai/use-policy",
  },
};

export function isHostedEngineId(value: unknown): value is HostedEngineId {
  return typeof value === "string" && (HOSTED_ENGINE_IDS as readonly string[]).includes(value);
}

/** What `songs.model` holds for a song made by a hosted engine. */
export function hostedSongModel(id: HostedEngineId): string {
  return `${id}:${HOSTED_ENGINES[id].model}`;
}

/** "ElevenLabs Music" for a song it made, null for a song made on this computer. */
export function hostedEngineOfSong(model: string): string | null {
  const id = model.split(":")[0];
  return isHostedEngineId(id) ? HOSTED_ENGINES[id].name : null;
}

/** GET /api/health and /api/settings → musicEngine. Safe for a paired phone. */
export interface MusicEngineSummary {
  id: MusicEngine;
  /** Null for the engine on this computer. */
  name: string | null;
  company: string | null;
  /** The one thing that stops it, in plain words. */
  problem: string | null;
}

export const LOCAL_ENGINE_SUMMARY: MusicEngineSummary = { id: "local", name: null, company: null, problem: null };

/** Said before a key is saved. It matches what elevenlabs.ts and lyria.ts put in a request. */
export function whatIsSentForMusic(id: HostedEngineId): string {
  const { company } = HOSTED_ENGINES[id];
  return `When you forge a song, your description and lyrics are sent to ${company}, with the style, language, length, tempo, key and time signature you set. Your library is not sent. Each variation is a separate request, and ${company} charges your account by its own prices.`;
}

/** Why a feature that only the local engine has is refused. */
export function needsLocalEngine(feature: string, id: HostedEngineId): string {
  return `${feature} needs the music engine on this computer, and ${HOSTED_ENGINES[id].name} is selected. In Settings on the computer, set Music engine back to "This computer", then try again.`;
}
