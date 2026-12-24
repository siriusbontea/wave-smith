/**
 * GET /api/providers/models?preset=<id>[&baseUrl=…] — the model names an API
 * service offers to the saved key, so the person picks from a real list
 * instead of typing a name from memory. Listing models is free at every
 * supported service.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { API_PRESET_INFO, API_PRESETS } from "@/lib/providers/catalog";
import { getAppSettings } from "@/lib/settings/app";
import { getSecret } from "@/lib/settings/secrets";
import { listCompatModels } from "@/lib/writer/openai-compat";

export const dynamic = "force-dynamic";

const QuerySchema = z
  .object({
    preset: z.enum(API_PRESETS),
    baseUrl: z.string().trim().url().max(300).regex(/^https?:\/\//i).optional(),
  })
  .strict();

export async function GET(req: Request) {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const parsed = QuerySchema.safeParse(params);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }
  const preset = API_PRESET_INFO[parsed.data.preset];
  const custom = preset.id === "custom";
  const baseUrl = custom ? (parsed.data.baseUrl ?? getAppSettings().lyricsApiBaseUrl) : preset.baseUrl;
  if (!baseUrl) {
    return NextResponse.json({ error: "Enter the server address first." }, { status: 400 });
  }
  const apiKey = getSecret(preset.secret);
  if (!custom && !apiKey) {
    return NextResponse.json({ error: `Add your ${preset.label} API key first.` }, { status: 400 });
  }
  try {
    const models = await listCompatModels({
      label: custom ? "Your server" : preset.label,
      baseUrl,
      apiKey,
      keyRequired: !custom,
    });
    return NextResponse.json({ models });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not list models." },
      { status: 502 },
    );
  }
}
