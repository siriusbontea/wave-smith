/**
 * GET  /api/settings — read app settings + storage stats.
 * PATCH /api/settings — update user preferences, the lyric connection and the
 * music engine.
 *
 * A saved key never comes back: the reply says where it is and its last four
 * characters. A paired phone is not told that much, nor the custom address.
 */
import fs from "node:fs";
import os from "node:os";
import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import {
  CONNECTION_MODES,
  getConnectionMode,
  getLyricsPolicy,
  setConnectionMode,
  setLyricsPolicy,
} from "@/lib/grok/mode";
import { clearGrokApiKeyFile, readGrokApiKey, saveGrokApiKey } from "@/lib/grok/secrets";
import { resolveGrokBinary } from "@/cli/grok-build.ts";
import { summarizeGrokUsage } from "@/lib/grok/usage";
import { checkServiceAddress } from "@/lib/providers/address";
import { SERVICE_IDS } from "@/lib/providers/catalog";
import { clearServiceKey, KEY_PATTERN, saveServiceKey } from "@/lib/providers/keys";
import {
  describeService,
  SERVICE_SETTING_PREFIX,
  setCustomAddress,
  setService,
  setServiceModel,
  summarizeService,
} from "@/lib/providers/service";
import { listSettings, setSetting } from "@/lib/settings/queries";
import { describeMusicEngine, resolveEngine, setMusicEngine, summarizeMusicEngine } from "@/lib/engine/choice";
import { MUSIC_ENGINES } from "@/lib/engine/hosted-catalog";
import { BASE_DIT_MODEL, baseModelOnDisk } from "@/lib/engine/base-model";
import { getLyricsClient } from "@/lib/lyrics";
import { lastGeneration } from "@/lib/queue/stats";
import { writerModel } from "@/lib/lyrics/writer-model";
import { authorizeWrite, classifyRequest, rejectedResponse, requestHost } from "@/lib/phone/access";
import { askIfDue } from "@/lib/update/daily";
import { setDaily, UPDATE_SETTING_PREFIX } from "@/lib/update/service";

export const dynamic = "force-dynamic";

function dirSizeBytes(dir: string): number {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${entry.name}`;
    if (entry.isDirectory()) total += dirSizeBytes(p);
    else total += fs.statSync(p).size;
  }
  return total;
}

export async function GET(req: Request) {
  const kind = classifyRequest(req);
  const denied = rejectedResponse(kind);
  if (denied) return denied;
  const viaPhone = kind === "phone";
  const engine = await resolveEngine()
    .engine.health()
    .catch(() => ({
      state: "offline" as const,
      modelsInitialized: false,
      llmInitialized: false,
      loadedModel: null,
      loadedLmModel: null,
    }));
  const lyricsAvailable = await getLyricsClient().available().catch(() => false);
  const settings = Object.fromEntries(
    Object.entries(listSettings()).filter(([key]) => !viaPhone || !(key.startsWith(SERVICE_SETTING_PREFIX) || key.startsWith(UPDATE_SETTING_PREFIX))),
  );
  const grokKey = readGrokApiKey();
  const mode = getConnectionMode();
  const binary = resolveGrokBinary({
    home: process.env.HOME?.trim() || os.homedir(),
    configuredPath: process.env.GROK_BIN,
  });
  const usage = summarizeGrokUsage();
  return NextResponse.json({
    settings,
    client: viaPhone ? "phone" : "mac",
    connection: {
      mode,
      lyricsPolicy: getLyricsPolicy(),
      grokConfigured: grokKey.key != null,
      grokKeySource: grokKey.source,
      grokModel: env.XAI_MODEL,
      modeFromEnv: process.env.WAVESMITH_CONNECTION_MODE?.trim() === mode,
      subscription: {
        found: binary.found,
        version: binary.version,
        path: viaPhone ? null : binary.path || null,
        usage,
      },
      service: viaPhone ? summarizeService() : describeService(),
    },
    paths: viaPhone
      ? null
      : {
          dataDir: env.dataDir,
          audioDir: env.audioDir,
          engineDir: env.ENGINE_DIR,
        },
    storage: {
      audioBytes: dirSizeBytes(env.audioDir),
      dbBytes: fs.existsSync(env.dbPath) ? fs.statSync(env.dbPath).size : 0,
    },
    engine,
    musicEngine: viaPhone ? summarizeMusicEngine() : describeMusicEngine(),
    lyrics: { available: lyricsAvailable, model: writerModel() },
    mockEngine: env.MOCK_ENGINE,
    extend: {
      model: BASE_DIT_MODEL,
      ready: env.MOCK_ENGINE || baseModelOnDisk(),
    },
    // Null until a song was made here. README's figures are from one Mac.
    lastGeneration: lastGeneration(),
  });
}

/** Stored only in the gitignored data dir. */
const NewKey = z
  .string()
  .trim()
  .min(1, "Paste the key first.")
  .max(500, "That is too long to be a key.")
  .regex(KEY_PATTERN, "That does not look like a key. A key has no spaces or line breaks.");

const PatchSchema = z
  .object({
    theme: z.enum(["dark", "light", "system"]).optional(),
    onboardingComplete: z.boolean().optional(),
    /** Ask once a day whether there is a newer version. Off until somebody turns it on. */
    dailyUpdateCheck: z.boolean().optional(),
    connectionMode: z.enum(CONNECTION_MODES).optional(),
    lyricsPolicy: z.enum(["standard", "unrestricted"]).optional(),
    /** Stored only in the gitignored data dir. Empty string clears the file. */
    xaiApiKey: z.string().max(500).optional(),
    clearXaiApiKey: z.boolean().optional(),
    /** Which service "Another service (your own key)" uses. */
    lyricService: z.enum(SERVICE_IDS).optional(),
    /** Which engine makes new songs. Saving a key does not change it. */
    musicEngine: z.enum(MUSIC_ENGINES).optional(),
    /** Google Lyria has no key of its own: it uses the one for the gemini service. */
    elevenLabsApiKey: NewKey.optional(),
    clearElevenLabsApiKey: z.boolean().optional(),
    /** One service's own settings. Choosing it is separate. */
    serviceSetup: z
      .object({
        service: z.enum(SERVICE_IDS),
        /** Empty goes back to the suggested model. */
        model: z
          .string()
          .trim()
          .max(200, "That model name is too long.")
          .regex(/^\P{Cc}*$/u, "A model name is one line of text.")
          .optional(),
        /** Custom only. Empty removes it. */
        address: z.string().trim().max(500, "That address is too long.").optional(),
        apiKey: NewKey.optional(),
        clearApiKey: z.boolean().optional(),
      })
      .strict()
      .optional(),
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
  const kind = classifyRequest(req);
  const write = authorizeWrite(req, kind);
  if (!write.ok) return NextResponse.json({ error: write.error }, { status: write.status });
  if (kind === "phone") {
    return NextResponse.json(
      { error: "Change this on the computer. A phone cannot switch on Grok or edit these settings." },
      { status: 403 },
    );
  }
  const setup = parsed.data.serviceSetup;
  let address = setup?.address;
  if (address !== undefined) {
    // The presets' addresses are fixed, so their keys cannot be sent elsewhere.
    if (setup?.service !== "custom") {
      return NextResponse.json({ error: "Only a custom service has an address to change." }, { status: 400 });
    }
    if (address) {
      const check = checkServiceAddress(address, ownPort(req));
      if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 400 });
      address = check.url;
    }
  }
  if (parsed.data.theme !== undefined) setSetting("theme", parsed.data.theme);
  if (parsed.data.onboardingComplete !== undefined) {
    setSetting("onboarding_complete", parsed.data.onboardingComplete ? "1" : "0");
  }
  if (parsed.data.dailyUpdateCheck !== undefined) {
    setDaily(parsed.data.dailyUpdateCheck);
    // The first time right away, and not again for a day. Nobody waits for the answer here.
    void askIfDue();
  }
  if (parsed.data.connectionMode !== undefined) setConnectionMode(parsed.data.connectionMode);
  if (parsed.data.lyricsPolicy !== undefined) setLyricsPolicy(parsed.data.lyricsPolicy);
  if (parsed.data.clearXaiApiKey) clearGrokApiKeyFile();
  if (parsed.data.xaiApiKey !== undefined) saveGrokApiKey(parsed.data.xaiApiKey);
  if (parsed.data.lyricService !== undefined) setService(parsed.data.lyricService);
  if (parsed.data.musicEngine !== undefined) setMusicEngine(parsed.data.musicEngine);
  if (parsed.data.clearElevenLabsApiKey) clearServiceKey("elevenlabs");
  if (parsed.data.elevenLabsApiKey !== undefined) saveServiceKey("elevenlabs", parsed.data.elevenLabsApiKey);
  let keyRemoved = false;
  if (setup) {
    if (setup.model !== undefined) setServiceModel(setup.service, setup.model);
    if (setup.clearApiKey) clearServiceKey(setup.service);
    if (address !== undefined) keyRemoved = setCustomAddress(address);
    if (setup.apiKey !== undefined) {
      saveServiceKey(setup.service, setup.apiKey);
      keyRemoved = false;
    }
  }
  // keyRemoved: the custom address moved to another server, so its old key was deleted.
  return NextResponse.json({ ok: true, keyRemoved });
}

function ownPort(req: Request): number | undefined {
  try {
    return Number(new URL(`http://${requestHost(req)}`).port || 80);
  } catch {
    return undefined;
  }
}
