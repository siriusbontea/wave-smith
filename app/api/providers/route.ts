/**
 * GET   /api/providers — everything Settings and the setup screen need to show
 *                        the lyric-writer and music-engine choices: the stored
 *                        choices, which keys are present (never the keys),
 *                        what is installed on this computer, and whether the
 *                        current choices are ready.
 * PATCH /api/providers — change those choices.
 *
 * Nothing here sends a paid request: readiness comes from local checks
 * (Ollama's model list, `grok models`, "is a key saved").
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { getEngineClient } from "@/lib/engine";
import { getLyricsClient } from "@/lib/lyrics";
import { clearWriterStatusCache } from "@/lib/lyrics/serial";
import { API_PRESETS, LYRICS_PROVIDERS, MUSIC_PROVIDER_INFO, MUSIC_PROVIDERS } from "@/lib/providers/catalog";
import { getAppSettings, updateAppSettings } from "@/lib/settings/app";
import { describeSecrets } from "@/lib/settings/secrets";
import { grokCliInfo } from "@/lib/writer/grok-cli";
import { listOllamaModels } from "@/lib/writer/ollama";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const settings = getAppSettings();
  // `grok models` takes about a second, so it is asked only when the screen
  // needs it (the Grok choice is open) or when Grok is the current writer.
  const wantGrok =
    new URL(req.url).searchParams.get("grok") === "1" || settings.lyricsProvider === "grok-cli";
  const [lyrics, ollamaModels, grok, engineHealth] = await Promise.all([
    getLyricsClient().status(),
    env.MOCK_ENGINE ? Promise.resolve([]) : listOllamaModels(),
    wantGrok && !env.MOCK_ENGINE ? grokCliInfo() : Promise.resolve(null),
    getEngineClient()
      .health()
      .catch(() => null),
  ]);
  return NextResponse.json({
    settings,
    secrets: describeSecrets(),
    lyrics,
    ollama: { running: ollamaModels !== null, models: ollamaModels ?? [] },
    grok,
    music: {
      provider: env.MOCK_ENGINE ? "local" : settings.musicProvider,
      ready: engineHealth?.state === "ready",
      problem: engineHealth?.problem ?? null,
    },
    mockEngine: env.MOCK_ENGINE,
  });
}

// Model names: letters, digits and the punctuation real model ids use.
const modelName = z.string().trim().max(120).regex(/^[\w.:/@+-]*$/, "Unexpected characters in the model name");

const PatchSchema = z
  .object({
    lyricsProvider: z.enum(LYRICS_PROVIDERS).optional(),
    lyricsLocalModel: modelName.min(1).optional(),
    lyricsApiPreset: z.enum(API_PRESETS).optional(),
    lyricsApiBaseUrl: z
      .union([z.literal(""), z.string().trim().url().max(300).regex(/^https?:\/\//i, "Use an http(s) address")])
      .optional(),
    lyricsApiModel: modelName.optional(),
    grokCliModel: modelName.optional(),
    musicProvider: z.enum(MUSIC_PROVIDERS).optional(),
    elevenLabsModel: z.enum(MUSIC_PROVIDER_INFO.elevenlabs.models as [string, ...string[]]).optional(),
    lyriaModel: z.enum(MUSIC_PROVIDER_INFO.lyria.models as [string, ...string[]]).optional(),
    engineLmModel: modelName.min(1).optional(),
  })
  .strict();

export async function PATCH(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  const patch = { ...parsed.data };
  // The model belongs to the service it was chosen for; switching service
  // without naming a model must not carry the old name across.
  if (patch.lyricsApiPreset && patch.lyricsApiModel === undefined) {
    if (patch.lyricsApiPreset !== getAppSettings().lyricsApiPreset) patch.lyricsApiModel = "";
  }
  updateAppSettings(patch);
  clearWriterStatusCache();
  return NextResponse.json({ ok: true, settings: getAppSettings() });
}
