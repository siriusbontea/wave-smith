/**
 * lib/providers/catalog.ts — the lyric services a person can use with their
 * own key, described once. No secrets and no Node imports, so the Settings
 * page and the server read the same names, links and defaults.
 *
 * A preset's address is fixed, so its key goes nowhere else. The custom address
 * can change: a key saved for it is then deleted, but LYRICS_API_KEY from the
 * environment goes to whatever address is entered. Where each address, model name and link came from is written
 * down in docs/PROVIDERS.md.
 */

export const SERVICE_IDS = ["openai", "gemini", "openrouter", "custom"] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

export interface LyricService {
  /** Shown in menus. */
  label: string;
  /** Used inside a sentence. See `sentenceStart` for the beginning of one. */
  name: string;
  /** OpenAI-compatible base address. Empty for custom: the person enters it. */
  baseUrl: string;
  /** Used until the person picks another. Empty when there is nothing to suggest. */
  defaultModel: string;
  modelHint: string;
  modelsUrl: string | null;
  keyRequired: boolean;
  /** Environment variable that holds the key. It wins over a saved key. */
  keyEnv: string;
  /** File name under the data folder for a key saved in Settings. */
  keyFile: string;
  keyUrl: string | null;
  /** Who applies content rules, in one plain note. */
  rules: string;
  policyUrl: string | null;
}

const OWN_RULES = "applies its own content rules and may refuse a request. Wavesmith adds no filter of its own.";

export const LYRIC_SERVICES: Record<ServiceId, LyricService> = {
  openai: {
    label: "OpenAI",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6.2-sol",
    modelHint: "The model decides the price.",
    modelsUrl: "https://developers.openai.com/api/docs/models",
    keyRequired: true,
    keyEnv: "OPENAI_API_KEY",
    keyFile: "openai-api-key",
    keyUrl: "https://platform.openai.com/api-keys",
    rules: `OpenAI ${OWN_RULES}`,
    policyUrl: "https://openai.com/policies/usage-policies/",
  },
  gemini: {
    label: "Google Gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-helium",
    modelHint: "The model decides the price.",
    modelsUrl: "https://ai.google.dev/gemini-api/docs/models",
    keyRequired: true,
    keyEnv: "GEMINI_API_KEY",
    keyFile: "gemini-api-key",
    keyUrl: "https://aistudio.google.com/apikey",
    rules:
      "Google applies its own content rules and may refuse a request. They prohibit sexually explicit content, so explicit lyrics are likely to be refused. Wavesmith adds no filter of its own.",
    policyUrl: "https://policies.google.com/terms/generative-ai/use-policy",
  },
  openrouter: {
    label: "OpenRouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    modelHint: "openrouter/auto lets OpenRouter pick a model each time, and the price follows its pick.",
    modelsUrl: "https://openrouter.ai/models",
    keyRequired: true,
    keyEnv: "OPENROUTER_API_KEY",
    keyFile: "openrouter-api-key",
    keyUrl: "https://openrouter.ai/keys",
    rules:
      "OpenRouter passes your request to the company that runs the model. Both apply their own content rules and may refuse a request. Wavesmith adds no filter of its own.",
    policyUrl: "https://openrouter.ai/terms",
  },
  custom: {
    label: "Custom address",
    name: "your custom service",
    baseUrl: "",
    defaultModel: "",
    modelHint: "Use the model name that server expects.",
    modelsUrl: null,
    keyRequired: false,
    keyEnv: "LYRICS_API_KEY",
    keyFile: "custom-service-api-key",
    keyUrl: null,
    rules: "Whoever runs that server decides its content rules, and it may refuse a request. Wavesmith adds no filter of its own.",
    policyUrl: null,
  },
};

export function isServiceId(value: unknown): value is ServiceId {
  return typeof value === "string" && (SERVICE_IDS as readonly string[]).includes(value);
}

/** "your custom service" becomes "Your custom service"; brand names stay as they are. */
export function sentenceStart(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Said before a key is saved. It matches what lib/grok/plan.ts and lib/lyrics/tasks.ts put in a request. */
export function whatIsSent(id: ServiceId): string {
  const to = id === "custom" ? "that address" : LYRIC_SERVICES[id].name;
  const base =
    `Each time you ask it to write lyrics, your prompt is sent to ${to}: the song description, style, language and the Explicit choice, ` +
    "including any lyrics you typed in the description. Improve description sends the description and whether the song is " +
    "instrumental. Suggest titles, on a song's page, sends that song's description and lyrics. Your audio is never sent.";
  return id === "custom"
    ? `${base} If the address is on this computer, Wavesmith sends it nowhere else. What that server does with it is up to that server.`
    : base;
}
