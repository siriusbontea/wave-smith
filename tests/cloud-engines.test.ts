/**
 * Hosted music engines (ElevenLabs Music, Google Lyria): who chooses them, what
 * is sent, and what happens when it goes wrong. No service is contacted: fetch
 * is stubbed in every test, and a call without a stub fails.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as enhancePOST } from "@/app/api/enhance/route";
import { POST as generatePOST } from "@/app/api/generate/route";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as jobsGET } from "@/app/api/jobs/route";
import { GET as exportGET } from "@/app/api/library/export/route";
import { GET as settingsGET, PATCH as settingsPATCH } from "@/app/api/settings/route";
import { POST as stopPOST } from "@/app/api/jobs/[id]/stop/route";
import { POST as editPOST } from "@/app/api/songs/[id]/edit/route";
import { doctorChecks, doctorFailed } from "@/cli/doctor";
import { CLI_HOSTED_ENGINES, readHostedChoice } from "@/cli/music-engine";
import { db, schema } from "@/lib/db";
import { AceStepClient } from "@/lib/engine/acestep";
import { hostedEngineInUse, resolveEngine, setMusicEngine } from "@/lib/engine/choice";
import { elevenLabsBody, ElevenLabsEngine, lyricsToChunks } from "@/lib/engine/elevenlabs";
import { audioKind } from "@/lib/engine/hosted";
import { HOSTED_ENGINE_IDS, HOSTED_ENGINES, hostedEngineOfSong } from "@/lib/engine/hosted-catalog";
import { lyriaInput, lyricsFromAnswer } from "@/lib/engine/lyria";
import { MockEngineClient } from "@/lib/engine/mock";
import type { GenerateRequest } from "@/lib/engine/types";
import { env } from "@/lib/env";
import { GATEWAY_SECRET_HEADER, PEER_HEADER, WAVESMITH_REQUEST_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";
import { clearServiceKey, saveServiceKey, serviceKeyPath } from "@/lib/providers/keys";
import { getQueue, Queue } from "@/lib/queue";
import { deleteSetting } from "@/lib/settings/queries";

const KEY = "hosted-test-do-not-leak-9Kq2";
/** Ten seconds long, whatever length was asked for. */
const MP3 = fs.readFileSync(path.resolve("public/demo-clip.mp3"));
const SECRET_TEXT = "raw-service-text";

const fetchMock = vi.fn<typeof fetch>();
const logged = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));

const mp3Reply = (bytes: Uint8Array = MP3, type = "audio/mpeg") =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type } });
const jsonReply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const lyriaReply = (data: string, text = "[Verse]\nHello") =>
  jsonReply({
    status: "completed",
    steps: [
      { type: "thought", content: [{ type: "text", text: "not this" }] },
      { type: "model_output", content: [{ type: "text", text }, { type: "audio", mime_type: "audio/mpeg", data }] },
    ],
  });

function choose(id: (typeof HOSTED_ENGINE_IDS)[number], key: string | null = KEY): void {
  env.MOCK_ENGINE = false;
  setMusicEngine(id);
  if (key) saveServiceKey(HOSTED_ENGINES[id].keyId, key);
}

async function forge(body: Record<string, unknown> = {}) {
  const res = await generatePOST(
    new Request("http://127.0.0.1:3000/api/generate", {
      method: "POST",
      body: JSON.stringify({ prompt: "dreamy synth-pop, night drive", variations: 1, ...body }),
    }),
  );
  expect(res.status).toBe(202);
  return finished(((await res.json()) as { jobId: string }).jobId);
}

async function finished(jobId: string) {
  return vi.waitFor(
    () => {
      const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get()!;
      if (job.status === "queued" || job.status === "running") throw new Error("still working");
      return job;
    },
    { timeout: 8000, interval: 20 },
  );
}

/** Queues a forge and returns at once. */
async function start(variations: number): Promise<string> {
  const res = await generatePOST(
    new Request("http://127.0.0.1:3000/api/generate", {
      method: "POST",
      body: JSON.stringify({ prompt: "slow song", variations }),
    }),
  );
  return ((await res.json()) as { jobId: string }).jobId;
}

const stop = (id: string) =>
  stopPOST(new Request("http://127.0.0.1:3000/x", { method: "POST", body: "{}" }), { params: Promise.resolve({ id }) });

const resultOf = (job: { result: string | null }) =>
  JSON.parse(job.result ?? "null") as { songIds: string[]; message?: string } | null;

/** A request that is answered by hand, or ends when Wavesmith hangs up. */
function slowReply() {
  let answer!: (res: Response) => void;
  let signal: AbortSignal | undefined;
  fetchMock.mockImplementationOnce((_url, init) => {
    signal = init!.signal!;
    return new Promise((resolve, reject) => {
      answer = resolve;
      signal!.addEventListener("abort", () => reject(signal!.reason as Error));
    });
  });
  return { answer: (res: Response) => answer(res), hungUp: () => signal?.aborted ?? false };
}

const requests = (n: number) => vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(n), { timeout: 5000 });
/** Long enough for the queue to ask again, if it were going to. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

function insertJob(status: "queued" | "running", musicEngine: string, result: unknown = null, variations = 2): string {
  const id = crypto.randomUUID();
  db.insert(schema.jobs)
    .values({
      id,
      type: "generate",
      status,
      payload: JSON.stringify({ prompt: "p", lyrics: "", instrumental: false, variations, musicEngine }),
      result: result ? JSON.stringify(result) : null,
      createdAt: Date.now(),
    })
    .run();
  return id;
}

const songs = () => db.select().from(schema.songs).all();
const jobCount = () => db.select().from(schema.jobs).all().length;
const sentBody = (call = 0) => JSON.parse(fetchMock.mock.calls[call]![1]!.body as string) as Record<string, unknown>;
/** Files left in the holding folders. */
function held(): string[] {
  const tmp = path.join(env.dataDir, "tmp");
  if (!fs.existsSync(tmp)) return [];
  return fs.readdirSync(tmp, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
}
const audioFolders = () => (fs.existsSync(env.audioDir) ? fs.readdirSync(env.audioDir) : []);

function insertSong(): string {
  const id = crypto.randomUUID();
  fs.mkdirSync(path.join(env.audioDir, id), { recursive: true });
  fs.writeFileSync(path.join(env.audioDir, id, "take.mp3"), MP3);
  db.insert(schema.songs)
    .values({
      id,
      title: "Saved",
      prompt: "pop",
      lyrics: "[verse]\nHi",
      tags: "[]",
      model: "acestep",
      variationGroupId: id,
      audioPath: `${id}/take.mp3`,
      artSeed: "a",
      durationS: 10,
      createdAt: Date.now(),
    })
    .run();
  return id;
}

const URL_SETTINGS = "http://127.0.0.1:3000/api/settings";
const macHeaders = {
  host: "127.0.0.1:3000",
  origin: "http://127.0.0.1:3000",
  "content-type": "application/json",
  [PEER_HEADER]: "127.0.0.1",
  [WAVESMITH_REQUEST_HEADER]: "1",
};
const phoneHeaders = {
  host: "100.64.0.8:8787",
  "content-type": "application/json",
  [PEER_HEADER]: "100.64.0.8",
  [WAVESMITH_REQUEST_HEADER]: "1",
  [GATEWAY_SECRET_HEADER]: gatewaySecret(),
};
const patch = (body: unknown, headers: Record<string, string> = macHeaders) =>
  settingsPATCH(new Request(URL_SETTINGS, { method: "PATCH", headers, body: JSON.stringify(body) }));

beforeEach(() => {
  // One queue for the whole file, as in the app, but it polls quickly.
  (globalThis as { __wavesmithQueue?: Queue }).__wavesmithQueue ??= new Queue({ pollMs: 5 });
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("no stub for this call"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  // In no test may a key or the service's own words reach a job, a song or the log.
  const stored = JSON.stringify([db.select().from(schema.jobs).all(), songs(), logged.map((s) => s.mock.calls)]);
  expect(stored).not.toContain(KEY);
  expect(stored).not.toContain(SECRET_TEXT);
  expect(held()).toEqual([]);
  env.MOCK_ENGINE = true;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  deleteSetting("music_engine");
  clearServiceKey("elevenlabs");
  clearServiceKey("gemini");
  db.delete(schema.songs).run();
  db.delete(schema.jobs).run();
  fs.rmSync(env.audioDir, { recursive: true, force: true });
});

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-hosted-"));
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe("choosing an engine", () => {
  it("uses this computer by default, even when keys exist", () => {
    env.MOCK_ENGINE = false;
    vi.stubEnv("ELEVENLABS_API_KEY", KEY);
    vi.stubEnv("GEMINI_API_KEY", KEY);
    expect(hostedEngineInUse()).toBeNull();
    expect(resolveEngine().engine).toBeInstanceOf(AceStepClient);
  });

  it("goes back to the default for a value it does not know", () => {
    env.MOCK_ENGINE = false;
    db.insert(schema.settings).values({ key: "music_engine", value: "somebody-else" }).run();
    expect(hostedEngineInUse()).toBeNull();
  });

  it("lets MOCK_ENGINE win, so demo mode never sends anything", async () => {
    choose("elevenlabs");
    env.MOCK_ENGINE = true;
    const original = (globalThis as { __wavesmithEngine?: unknown }).__wavesmithEngine;
    (globalThis as { __wavesmithEngine?: unknown }).__wavesmithEngine = new MockEngineClient();
    try {
      expect((await forge()).status).toBe("succeeded");
      expect(songs()[0]!.model).toBe("mock");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      (globalThis as { __wavesmithEngine?: unknown }).__wavesmithEngine = original;
    }
  });

  it("saving a key does not select its engine", async () => {
    env.MOCK_ENGINE = false;
    expect((await patch({ elevenLabsApiKey: KEY })).status).toBe(200);
    expect(hostedEngineInUse()).toBeNull();
    expect((await patch({ musicEngine: "elevenlabs" })).status).toBe(200);
    expect(hostedEngineInUse()).toBe("elevenlabs");
  });

  it("does not send a song that was queued before the switch", async () => {
    env.MOCK_ENGINE = false;
    saveServiceKey("elevenlabs", KEY);
    // The worker takes the job only after this turn, like a job waiting in line.
    const waiting = crypto.randomUUID();
    db.insert(schema.jobs)
      .values({
        id: waiting,
        type: "generate",
        status: "queued",
        payload: JSON.stringify({ prompt: "p", lyrics: "", instrumental: false, variations: 1, musicEngine: "local" }),
        createdAt: Date.now() - 1000,
      })
      .run();
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply());
    expect((await forge()).status).toBe("succeeded");
    const job = await finished(waiting);
    expect(job.error).toContain("was changed to ElevenLabs Music while this song was waiting");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("features that need this computer", () => {
  const edit = (id: string, body: unknown) =>
    editPOST(new Request("http://127.0.0.1:3000/x", { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    });

  it.each(HOSTED_ENGINE_IDS)("a section edit is refused with a hosted engine (%s), and no job is made", async (id) => {
    choose(id);
    const res = await edit(insertSong(), { action: "repaint", startS: 1, endS: 5, lyrics: "x" });
    expect(res.status).toBe(409);
    const { error } = (await res.json()) as { error: string };
    expect(error).toContain('set Music engine back to "This computer"');
    expect(error).toContain(HOSTED_ENGINES[id].name);
    expect(jobCount()).toBe(0);
  });

  it.each(HOSTED_ENGINE_IDS)("extend is refused with a hosted engine (%s), and no job is made", async (id) => {
    choose(id);
    const res = await edit(insertSong(), { action: "extend", extendS: 15 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain('back to "This computer"');
    expect(jobCount()).toBe(0);
  });

  it("an edit already in line when the engine is switched to a hosted one is refused, not sent", async () => {
    choose("lyria");
    const parentSongId = insertSong();
    const { id } = getQueue().submit("generate", {
      prompt: "pop",
      lyrics: "x",
      instrumental: false,
      variations: 1,
      edit: { kind: "extend", parentSongId, srcAudioPath: "/none", repaintingStart: 1, repaintingEnd: 2 },
    });
    const job = await finished(id);
    expect(job.error).toContain('back to "This computer"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the hosted client itself refuses an edit", async () => {
    choose("elevenlabs");
    const { engine } = resolveEngine();
    await expect(
      engine.generate({ prompt: "p", lyrics: "", batchSize: 1, seeds: [1], taskType: "repaint" }),
    ).rejects.toThrow("needs the music engine on this computer");
  });

  it("Enhance is refused in plain words", async () => {
    choose("lyria");
    const res = await enhancePOST(
      new Request("http://127.0.0.1:3000/x", { method: "POST", body: JSON.stringify({ prompt: "p" }) }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("Enhance needs the music engine on this computer");
  });
});

describe("a song from ElevenLabs", () => {
  it("is asked for once and saved with its real length and its maker", async () => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply());
    const job = await forge({ durationS: 120, bpm: 90, keyScale: "A minor", seed: 7 });
    expect(job.status).toBe("succeeded");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/music");
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init!.headers).toEqual({ "Content-Type": "application/json", "xi-api-key": KEY });
    expect(sentBody()).toEqual({
      model_id: "music_v2_5",
      prompt: "dreamy synth-pop, night drive, 90 BPM, in A minor",
      force_instrumental: false,
      music_length_ms: 120_000,
    });

    const [song] = songs();
    expect(song).toMatchObject({ model: "elevenlabs:music_v2_5", seed: null, lyrics: null, bpm: null });
    expect(song!.durationS).toBeCloseTo(10, 0);
    expect(hostedEngineOfSong(song!.model)).toBe("ElevenLabs Music");
    expect(fs.readFileSync(path.join(env.audioDir, song!.audioPath)).equals(MP3)).toBe(true);
  });

  it("gets the person's own lyrics as sections, with no word lost", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const lyrics = `[Verse]\n${long}\n${Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n")}\n\n[Outro]`;
    const body = elevenLabsBody({ prompt: "pop, sad", lyrics, batchSize: 1, seeds: [1] });
    expect(Object.keys(body).sort()).toEqual(["composition_plan", "model_id"]);
    const { chunks } = body.composition_plan as { chunks: ReturnType<typeof lyricsToChunks> };
    for (const { text, positive_styles } of chunks) {
      expect(text.split("\n").length).toBeLessThanOrEqual(30);
      for (const line of text.split("\n")) expect(line.length).toBeLessThanOrEqual(200);
      expect(positive_styles).toEqual(["pop", "sad"]);
    }
    const words = (text: string) => text.split(/\s+/).filter(Boolean);
    expect(chunks.flatMap(({ text }) => words(text))).toEqual(words(lyrics));
  });

  it("keeps every section length inside the documented limits", () => {
    const total = (lyrics: string, s?: number) => {
      const lengths = lyricsToChunks(lyrics, ["pop"], s).map((c) => c.duration_ms);
      for (const ms of lengths) {
        expect(Number.isInteger(ms)).toBe(true);
        expect(ms).toBeGreaterThanOrEqual(3_000);
        expect(ms).toBeLessThanOrEqual(120_000);
      }
      return lengths.reduce((a, b) => a + b, 0);
    };
    expect(total("[Verse]\na\nb\nc\n[Chorus]\nd", 40)).toBe(40_000);
    // A one-line section next to a long one: the total still holds.
    expect(total(`[A]\nx\n[B]\n${"y\n".repeat(29)}`, 60)).toBe(60_000);
    // One section cannot be longer than two minutes.
    expect(total("[Verse]\na", 300)).toBe(120_000);
    expect(total(Array.from({ length: 190 }, (_, i) => `[S${i}]\na\nb`).join("\n"))).toBeLessThanOrEqual(600_000);
  });

  it("refuses lyrics with too many sections before anything is sent", async () => {
    choose("elevenlabs");
    const job = await forge({ lyrics: "[a]\nx\n".repeat(201) });
    expect(job.error).toContain("more sections than fit");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a song from Google Lyria", () => {
  it("is asked for in words, not kept by Google, and saved as the file it is", async () => {
    choose("lyria");
    fetchMock.mockResolvedValueOnce(lyriaReply(MP3.toString("base64")));
    const job = await forge({ durationS: 120, vocalLanguage: "ru", timeSignature: "6" });
    expect(job.status).toBe("succeeded");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init!.headers).toEqual({
      "Content-Type": "application/json",
      "Api-Revision": "2026-05-20",
      "x-goog-api-key": KEY,
    });
    expect(sentBody()).toEqual({
      model: "lyria-4",
      input: "Create a 2-minute song.\n\ndreamy synth-pop, night drive, in 6/8 time, vocals in Russian",
      store: false,
    });
    expect(songs()[0]).toMatchObject({ model: "lyria:lyria-4", lyrics: "[Verse]\nHello", seed: null });
    expect(songs()[0]!.audioPath).toMatch(/take\.mp3$/);
  });

  it("gets the person's lyrics, or a plain request for no vocals", () => {
    const base: GenerateRequest = { prompt: "folk", lyrics: "[verse]\nHello", batchSize: 1, seeds: [1] };
    expect(lyriaInput(base)).toBe("folk\n\nLyrics:\n[Verse]\nHello");
    expect(lyriaInput({ ...base, lyrics: "[inst]", vocalLanguage: "ru" })).toBe("folk\n\nInstrumental only, no vocals.");
  });

  it("takes returned text for lyrics only when it has a section tag", () => {
    expect(lyricsFromAnswer("[Chorus]\nHey")).toBe("[Chorus]\nHey");
    expect(lyricsFromAnswer("A song about rain in three parts.")).toBeNull();
    expect(lyricsFromAnswer(`[Verse]\n${"a".repeat(10_001)}`)).toBeNull();
  });

  it("an answer without a song, or one that is not finished, saves nothing", async () => {
    choose("lyria");
    for (const body of [null, [], { steps: "x" }, { status: "completed", steps: [] }, { status: "failed", steps: [null] }]) {
      fetchMock.mockResolvedValueOnce(jsonReply(body));
      expect((await forge()).error).toContain("not with a song Wavesmith can play");
    }
    expect(songs()).toEqual([]);
  });
});

describe("when it goes wrong", () => {
  it.each(HOSTED_ENGINE_IDS)("a missing key is said plainly and nothing is sent (%s)", async (id) => {
    choose(id, null);
    const job = await forge();
    expect(job.status).toBe("failed");
    expect(job.error).toContain(`there is no ${HOSTED_ENGINES[id].keyLabel}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["elevenlabs", 401, { detail: { message: `${SECRET_TEXT} ${KEY}` } }, "rejected the API key"],
    ["elevenlabs", 402, { detail: { message: SECRET_TEXT } }, "asks for payment"],
    ["elevenlabs", 403, {}, "did not allow this request"],
    ["elevenlabs", 429, { detail: { status: "too_many_concurrent_requests" } }, "Wavesmith did not try again"],
    ["elevenlabs", 400, { detail: { status: "bad_prompt", data: { prompt_suggestion: SECRET_TEXT } } }, "content rules"],
    ["elevenlabs", 422, { detail: [{ msg: SECRET_TEXT }] }, "didn't accept the request"],
    ["elevenlabs", 500, SECRET_TEXT, "had a problem"],
    ["lyria", 400, { error: { code: "recitation", message: SECRET_TEXT } }, "content rules"],
    ["lyria", 400, [{ error: { code: "failed_precondition", message: SECRET_TEXT } }], "may not be set up for music"],
    ["lyria", 429, { error: { code: "quota_exceeded" } }, "limit was reached"],
    ["lyria", 404, {}, "doesn't know the address or model"],
  ] as const)("%s answering %i fails once, in Wavesmith's words", async (id, status, body, words) => {
    choose(id);
    fetchMock.mockResolvedValueOnce(jsonReply(body, status));
    const job = await forge({ variations: 3 });
    expect(job.status).toBe("failed");
    expect(job.error).toContain(words);
    // No retry, and no request for the takes that were left.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(songs()).toEqual([]);
    expect(audioFolders()).toEqual([]);
  });

  it.each([
    ["a web page", () => mp3Reply(Buffer.from("<!doctype html><p>hello</p>"), "text/html"), "not with a song"],
    ["a web page called audio", () => mp3Reply(Buffer.from("<!doctype html><p>hi</p>")), "not with a song"],
    ["an empty file", () => mp3Reply(Buffer.alloc(0)), "not with a song"],
    ["noise behind an MP3 label", () => mp3Reply(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(5000, 7)])), "not with a song"],
    ["a redirect", () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8001/" } }), "another address"],
  ])("%s is not saved as a song", async (_what, reply, words) => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(reply());
    expect((await forge()).error).toContain(words);
    expect(songs()).toEqual([]);
    expect(audioFolders()).toEqual([]);
  });

  it.each(["binary/octet-stream", "text/html", ""])("audio sent as %j is still saved", async (type) => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply(MP3, type));
    expect((await forge()).status).toBe("succeeded");
    expect(songs()).toHaveLength(1);
  });

  it("gives up on an answer without an end", async () => {
    choose("elevenlabs");
    let sent = 0;
    const cancelled = vi.fn();
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024 * 1024;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel: cancelled,
    });
    fetchMock.mockResolvedValueOnce(new Response(endless, { headers: { "content-type": "audio/mpeg" } }));
    expect((await forge()).error).toContain("far more than a song");
    expect(cancelled).toHaveBeenCalled();
    expect(sent).toBeLessThan(50 * 1024 * 1024);
  });

  it("a dropped connection and a slow answer are told apart, and the error is not quoted", async () => {
    choose("lyria");
    fetchMock.mockRejectedValueOnce(new TypeError(`${SECRET_TEXT} ${KEY}`));
    expect((await forge()).error).toContain("connection to Google Lyria failed");
    fetchMock.mockRejectedValueOnce(new TypeError("x", { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } }));
    expect((await forge()).error).toContain("took too long");
  });

  it("hangs up when the queue gives up waiting", async () => {
    choose("elevenlabs");
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce((_url, init) => {
      signal = init!.signal!;
      return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason as Error)));
    });
    class Impatient extends ElevenLabsEngine {
      override taskBudgetMs() {
        return 0;
      }
    }
    const queue = new Queue({ engine: new Impatient(), pollMs: 5, timeoutMs: 200 });
    const job = await finished(
      queue.enqueue("generate", { prompt: "p", lyrics: "", instrumental: false, variations: 2 }),
    );
    expect(job.status).toBe("failed");
    expect(signal!.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("knows audio by its first bytes", () => {
    expect(audioKind(MP3)).toBe("mp3");
    expect(audioKind(Buffer.from("RIFF0000WAVEfmt "))).toBe("wav");
    expect(audioKind(Buffer.from("RIFF0000AVI fmt "))).toBeNull();
    expect(audioKind(Buffer.from('{"error":"no audio"}'))).toBeNull();
  });
});

describe("finished songs", () => {
  it("are kept when a hosted engine answers ok, ok, 429", async () => {
    choose("elevenlabs");
    fetchMock
      .mockResolvedValueOnce(mp3Reply())
      .mockResolvedValueOnce(mp3Reply())
      .mockResolvedValueOnce(jsonReply({ detail: { message: SECRET_TEXT } }, 429));
    const job = await forge({ variations: 3 });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(job).toMatchObject({ status: "succeeded", error: null });
    const result = resultOf(job)!;
    expect(result.message).toMatch(/^2 of 3 songs were made and saved\. Song 3 failed: .*limit was reached/);
    expect(songs().map((song) => song.id).sort()).toEqual([...result.songIds].sort());
    expect(audioFolders()).toHaveLength(2);
    for (const song of songs()) {
      expect(fs.readFileSync(path.join(env.audioDir, song.audioPath)).equals(MP3)).toBe(true);
    }
  });

  it("are kept after a failure in the middle, and no more are asked for", async () => {
    choose("lyria");
    fetchMock.mockResolvedValueOnce(lyriaReply(MP3.toString("base64"))).mockResolvedValueOnce(jsonReply({}, 500));
    const job = await forge({ variations: 4 });
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(resultOf(job)!.message).toMatch(/^1 of 4 songs was made and saved\. Song 2 failed, and no more were asked for: /);
    expect(songs()).toHaveLength(1);
  });

  it("are kept when the disk refuses the next one, with no half-saved file", async () => {
    choose("elevenlabs");
    fetchMock.mockImplementation(async () => mp3Reply());
    const real = ElevenLabsEngine.prototype.downloadAudio;
    let copies = 0;
    const spy = vi.spyOn(ElevenLabsEngine.prototype, "downloadAudio").mockImplementation(async function (
      this: ElevenLabsEngine,
      url,
      dest,
    ) {
      copies += 1;
      if (copies < 2) return real.call(this, url, dest);
      fs.writeFileSync(dest, "half");
      throw new Error("ENOSPC");
    });
    try {
      const job = await forge({ variations: 2 });
      expect(resultOf(job)!.message).toContain("1 of 2 songs was made and saved. 1 song arrived but could not be saved.");
      expect(songs()).toHaveLength(1);
      expect(audioFolders()).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    // Everything arrives before the queue looks: two are lost, one is saved.
    { fail: [1, 2], variations: 3, saved: 1, words: ["2 songs arrived but could not be saved.", "charge for them."], not: ["not asked for", "One more"] },
    { fail: [2, 3, 4], variations: 4, saved: 1, words: ["3 songs arrived but could not be saved."], not: ["not asked for", "One more"] },
  ])("are kept and counted when saving $fail of $variations goes wrong", async ({ fail, variations, saved, words, not }) => {
    choose("elevenlabs");
    fetchMock.mockImplementation(async () => mp3Reply());
    const real = ElevenLabsEngine.prototype.downloadAudio;
    const realTask = ElevenLabsEngine.prototype.getTask;
    let copies = 0;
    // The queue sees the task only once it is over.
    const task = vi.spyOn(ElevenLabsEngine.prototype, "getTask").mockImplementation(async function (this: ElevenLabsEngine, id) {
      return vi.waitFor(async () => {
        const status = await realTask.call(this, id);
        if (status.state === "running") throw new Error("not yet");
        return status;
      }, { timeout: 5000 });
    });
    const copy = vi.spyOn(ElevenLabsEngine.prototype, "downloadAudio").mockImplementation(async function (this: ElevenLabsEngine, url, dest) {
      copies += 1;
      if (fail.includes(copies)) throw new Error("ENOSPC");
      return real.call(this, url, dest);
    });
    try {
      const { message } = resultOf(await forge({ variations }))!;
      expect(message).toMatch(new RegExp(`^${saved} of ${variations} songs was made and saved\\.`));
      for (const text of words) expect(message).toContain(text);
      for (const text of not) expect(message).not.toContain(text);
      expect(songs()).toHaveLength(saved);
      expect(audioFolders()).toHaveLength(saved);
    } finally {
      copy.mockRestore();
      task.mockRestore();
    }
  });

  it("the message counts a lost song, one cut off and one never asked for", async () => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply());
    const second = slowReply();
    let release!: () => void;
    const copying = new Promise<void>((resolve) => (release = resolve));
    const copy = vi.spyOn(ElevenLabsEngine.prototype, "downloadAudio").mockImplementation(async () => {
      await copying;
      throw new Error("ENOSPC");
    });
    try {
      const id = await start(4);
      await requests(2);
      release();
      const job = await finished(id);
      expect(second.hungUp()).toBe(true);
      expect(job).toMatchObject({ status: "failed", result: null });
      expect(job.error).toBe(
        "1 song arrived but could not be saved. Check the free disk space. ElevenLabs may still charge for it. " +
          "One more was still being made when Wavesmith stopped it, and ElevenLabs may still charge for that one. 2 were not asked for.",
      );
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      copy.mockRestore();
    }
  });

  it("are not kept by the local engine: a failed take still saves nothing", async () => {
    class SecondDownloadFails extends MockEngineClient {
      private calls = 0;
      override async downloadAudio(url: string, dest: string) {
        this.calls += 1;
        if (this.calls === 2) throw new Error("the second take is gone");
        return super.downloadAudio(url, dest);
      }
    }
    const queue = new Queue({ engine: new SecondDownloadFails(), pollMs: 5 });
    const job = await finished(
      queue.enqueue("generate", { prompt: "p", lyrics: "", instrumental: true, variations: 3 }),
    );
    expect(job).toMatchObject({ status: "failed", error: "the second take is gone", result: null });
    expect(songs()).toEqual([]);
    expect(audioFolders()).toEqual([]);
  });

  it("a repeated click after a short result still finds the same job", async () => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply()).mockResolvedValueOnce(jsonReply({}, 429));
    const idempotencyKey = "one-click-only";
    const first = await forge({ variations: 2, idempotencyKey });
    expect((await forge({ variations: 2, idempotencyKey })).id).toBe(first.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("ending a hosted forge early", () => {
  it("stop: a running hosted forge requests no further take and keeps what is finished", async () => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply());
    const second = slowReply();
    const id = await start(3);
    await requests(2);
    const listed = (await (await jobsGET()).json()) as { jobs: { id: string; canStop: boolean }[] };
    expect(listed.jobs.find((job) => job.id === id)!.canStop).toBe(true);
    expect((await stop(id)).status).toBe(202);
    const job = await finished(id);
    await settle();
    expect(second.hungUp()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(job.status).toBe("succeeded");
    expect(resultOf(job)!.message).toBe(
      "1 of 3 songs was made and saved. This forge was stopped while ElevenLabs Music was making a song. ElevenLabs may still charge for that one.",
    );
    expect(songs()).toHaveLength(1);
    expect((await stop(id)).status).toBe(409);
  });

  it("stop: during the first take nothing is saved, and the charge is mentioned", async () => {
    choose("lyria");
    slowReply();
    const id = await start(2);
    await requests(1);
    await stop(id);
    const job = await finished(id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("Google may still charge for that one.");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stop: right after the click, or while waiting in line, nothing is sent", async () => {
    choose("elevenlabs");
    const first = slowReply();
    const running = await start(1);
    const waiting = await start(2);
    expect((await stop(waiting)).status).toBe(202);
    expect((await finished(waiting)).error).toBe("This forge was stopped before anything was sent to ElevenLabs Music.");
    await requests(1);
    first.answer(mp3Reply());
    expect((await finished(running)).status).toBe("succeeded");

    const early = await start(2);
    await stop(early);
    expect((await finished(early)).error).toContain("before anything was sent");
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stop: switching to "This computer" mid-forge requests no further take', async () => {
    choose("elevenlabs");
    const first = slowReply();
    const id = await start(3);
    await requests(1);
    expect((await patch({ musicEngine: "local" })).status).toBe(200);
    // The take that was already asked for may finish.
    expect(first.hungUp()).toBe(false);
    first.answer(mp3Reply());
    const job = await finished(id);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resultOf(job)!.message).toBe(
      "1 of 3 songs was made and saved. The music engine was changed in Settings, so no more songs were asked for.",
    );
  });

  it("stop at a restart: a hosted job still waiting is not sent and says nothing was sent", async () => {
    choose("elevenlabs");
    const id = insertJob("queued", "elevenlabs");
    new Queue({ pollMs: 5 });
    const job = await finished(id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("nothing was sent to ElevenLabs Music");
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stop at a restart: a hosted job that was running says it may have been charged", async () => {
    choose("lyria");
    const none = insertJob("running", "lyria");
    const songId = insertSong();
    const some = insertJob("running", "lyria", { songIds: [songId], variationGroupId: "g", requested: 2 });
    const local = insertJob("running", "local");
    new Queue({ pollMs: 5 });
    const lost = await finished(none);
    expect(lost.status).toBe("failed");
    expect(lost.error).toContain("No song was saved, and Google may still charge for this forge.");
    const partly = await finished(some);
    expect(partly.status).toBe("succeeded");
    expect(resultOf(partly)).toMatchObject({ songIds: [songId] });
    expect(resultOf(partly)!.message).toMatch(/^1 of 2 songs was made and saved\. .*Google may still charge for it\.$/);
    expect((await finished(local)).error).toBe("Interrupted by an app restart — please forge again.");
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("each song is on record while the next one is still being made", async () => {
    choose("elevenlabs");
    fetchMock.mockResolvedValueOnce(mp3Reply());
    const second = slowReply();
    const id = await start(2);
    await requests(2);
    // This is what a crash at this moment would leave behind.
    await vi.waitFor(() => {
      const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get()!;
      expect(job.status).toBe("running");
      expect(resultOf(job)?.songIds).toEqual(songs().map((song) => song.id));
      expect(songs()).toHaveLength(1);
    });
    second.answer(mp3Reply());
    expect(resultOf(await finished(id))!.message).toBeUndefined();
    expect(songs()).toHaveLength(2);
  });

  it("a job for this computer has no stop, and an unknown one is not found", async () => {
    env.MOCK_ENGINE = false;
    const id = insertJob("running", "local");
    expect((await stop(id)).status).toBe(409);
    expect((await stop("nope")).status).toBe(404);
    const { jobs } = (await (await jobsGET()).json()) as { jobs: { id: string; canStop: boolean }[] };
    expect(jobs.find((job) => job.id === id)!.canStop).toBe(false);
  });

  it("test generation is refused by the server, and no job is made", async () => {
    choose("elevenlabs");
    const res = await generatePOST(
      new Request("http://127.0.0.1:3000/x", {
        method: "POST",
        body: JSON.stringify({ prompt: "short test jingle for health check", variations: 1, durationS: 10, test: true }),
      }),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("Nothing was sent");
    expect(jobCount()).toBe(0);
  });
});

describe("while setup is running", () => {
  const file = () => path.join(env.dataDir, "setup-progress.json");
  const progress = (body: Record<string, unknown>) => fs.writeFileSync(file(), JSON.stringify({ message: "x", ...body }));
  const post = () =>
    generatePOST(
      new Request("http://127.0.0.1:3000/x", { method: "POST", body: JSON.stringify({ prompt: "p", variations: 1 }) }),
    );
  afterEach(() => fs.rmSync(file(), { force: true }));

  it.each(HOSTED_ENGINE_IDS)("setup is running: a hosted forge is refused, with no job and no request (%s)", async (id) => {
    choose(id);
    progress({ running: true, phase: "weights", percent: 10 });
    const res = await post();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("Forge after setup has finished.");
    await settle();
    expect(jobCount()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["failed", "stopped", "done"])("setup is running no longer (%s): a hosted forge is accepted", async (phase) => {
    choose("elevenlabs");
    progress({ running: false, phase });
    fetchMock.mockResolvedValueOnce(mp3Reply());
    expect((await forge()).status).toBe("succeeded");
  });

  it("setup is running, but its installer died: the old note does not lock forging out", async () => {
    choose("elevenlabs");
    progress({ running: true, phase: "weights" });
    const uptime = vi.spyOn(os, "uptime").mockReturnValue(30 * 24 * 3600);
    try {
      const at = (msAgo: number) => fs.utimesSync(file(), new Date(), new Date(Date.now() - msAgo));
      // A long silent step is not a dead installer.
      at(90 * 60_000);
      expect((await post()).status).toBe(409);
      at(3 * 3600_000);
      fetchMock.mockImplementation(async () => mp3Reply());
      expect((await forge()).status).toBe("succeeded");
      // Written before the computer was started again.
      at(10 * 60_000);
      expect((await post()).status).toBe(409);
      uptime.mockReturnValue(120);
      expect((await forge()).status).toBe("succeeded");
    } finally {
      uptime.mockRestore();
    }
  });

  it("setup is running again when a waiting hosted job comes up: it is not sent", async () => {
    choose("elevenlabs");
    const waiting = insertJob("queued", "elevenlabs");
    progress({ running: true, phase: "setup" });
    // Any new job wakes the queue.
    getQueue().submit("generate", { prompt: "p", lyrics: "", instrumental: false, variations: 1 });
    const job = await finished(waiting);
    expect(job.error).toContain("Forge after setup has finished. Nothing was sent.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("setup is running: a song for this computer is still put in line, as before", async () => {
    env.MOCK_ENGINE = false;
    progress({ running: true, phase: "weights" });
    const res = await post();
    expect(res.status).toBe(202);
    await finished(((await res.json()) as { jobId: string }).jobId);
  });
});

describe("the key and the phone", () => {
  it("keeps the ElevenLabs key in a private file and never returns it", async () => {
    choose("elevenlabs", null);
    expect((await patch({ elevenLabsApiKey: KEY })).status).toBe(200);
    expect(fs.statSync(serviceKeyPath("elevenlabs")).mode & 0o777).toBe(0o600);
    fetchMock.mockResolvedValue(mp3Reply());
    await forge();
    const texts = await Promise.all(
      [
        await settingsGET(new Request(URL_SETTINGS, { headers: macHeaders })),
        await healthGET(),
        await jobsGET(),
        await exportGET(),
      ].map((res) => res.text()),
    );
    for (const text of texts) expect(text).not.toContain(KEY);
    expect(texts[0]).toContain(KEY.slice(-4));
    expect(texts[1]).not.toContain(KEY.slice(-4));
    expect((await patch({ clearElevenLabsApiKey: true })).status).toBe(200);
    expect(fs.existsSync(serviceKeyPath("elevenlabs"))).toBe(false);
  });

  it("refuses a key that cannot be a header, and an unknown engine", async () => {
    expect((await patch({ elevenLabsApiKey: "two words" })).status).toBe(400);
    expect((await patch({ musicEngine: "suno" })).status).toBe(400);
    choose("elevenlabs", null);
    vi.stubEnv("ELEVENLABS_API_KEY", "two words");
    expect((await forge()).error).toContain("Nothing was sent");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a phone cannot change the engine or a key, and is told only the name", async () => {
    choose("elevenlabs");
    for (const body of [{ musicEngine: "local" }, { elevenLabsApiKey: "x".repeat(20) }, { clearElevenLabsApiKey: true }]) {
      expect((await patch(body, phoneHeaders)).status).toBe(403);
    }
    expect(hostedEngineInUse()).toBe("elevenlabs");
    const text = await (await settingsGET(new Request(URL_SETTINGS, { headers: phoneHeaders }))).text();
    expect(text).not.toContain(KEY.slice(-4));
    expect((JSON.parse(text) as { musicEngine: unknown }).musicEngine).toEqual({
      id: "elevenlabs",
      name: "ElevenLabs Music",
      company: "ElevenLabs",
      problem: null,
    });
  });

  it("health names the hosted engine and does not offer Extend", async () => {
    choose("lyria", null);
    const body = (await (await healthGET()).json()) as {
      engine: { state: string };
      musicEngine: { id: string; problem: string };
      extend: { ready: boolean; hint: string };
    };
    expect(body.musicEngine.id).toBe("lyria");
    expect(body.musicEngine.problem).toContain("no Google Gemini API key");
    expect(body.extend.ready).toBe(false);
    expect(body.extend.hint).toContain('back to "This computer"');
  });
});

describe("wavesmith doctor", () => {
  const ok = { ok: true, version: "v26.0.0" };
  const input = {
    commands: { brew: ok, node: ok, pnpm: ok, uv: ok, ffmpeg: ok, python312: ok, git: ok },
    diskFreeBytes: 10 * 1024 ** 3,
    weightsPresent: false,
    port3000: [],
    port8001: [],
    engineHealthy: false,
  };

  it("asks for the models only when songs are made on this computer", () => {
    expect(doctorFailed(doctorChecks(input))).toBe(true);
    const hosted = { name: "Google Lyria", keyEnv: "GEMINI_API_KEY", hasKey: true };
    expect(doctorFailed(doctorChecks({ ...input, hosted }))).toBe(false);
    const failed = doctorChecks({ ...input, hosted: { ...hosted, hasKey: false } }).filter((check) => !check.ok);
    expect(failed.map((check) => check.name)).toEqual(["Music engine"]);
  });

  it("reads the choice from the library file, and demo mode wins", () => {
    expect(readHostedChoice(scratch, {}, null)).toBeNull();
    fs.mkdirSync(path.join(scratch, "data"));
    const file = new Database(path.join(scratch, "data", "wavesmith.db"));
    file.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)");
    const set = file.prepare("INSERT OR REPLACE INTO settings VALUES ('music_engine', ?)");
    set.run("local");
    expect(readHostedChoice(scratch, {}, null)).toBeNull();
    set.run("lyria");
    const choice = { name: "Google Lyria", keyEnv: "GEMINI_API_KEY" };
    expect(readHostedChoice(scratch, {}, null)).toEqual({ ...choice, hasKey: false });
    expect(readHostedChoice(scratch, {}, `GEMINI_API_KEY=${KEY}`)).toEqual({ ...choice, hasKey: true });
    expect(readHostedChoice(scratch, { MOCK_ENGINE: "1" }, null)).toBeNull();
    file.close();
  });

  it("uses the names and key places the app uses", () => {
    for (const id of HOSTED_ENGINE_IDS) {
      const { name, keyEnv, keyId } = HOSTED_ENGINES[id];
      expect(CLI_HOSTED_ENGINES[id]).toEqual({ name, keyEnv, keyFile: path.basename(serviceKeyPath(keyId)) });
    }
  });
});
