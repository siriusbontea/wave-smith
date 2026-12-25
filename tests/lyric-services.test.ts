/**
 * "Another service (your own key)": what is sent, where, and what happens when
 * it goes wrong. No request leaves this computer: fetch is stubbed, except in
 * the "real sockets" tests, which talk to a small server on 127.0.0.1.
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as healthGET } from "@/app/api/health/route";
import { GET as exportGET } from "@/app/api/library/export/route";
import { POST as lyricsPOST } from "@/app/api/lyrics/route";
import { GET as settingsGET, PATCH as settingsPATCH } from "@/app/api/settings/route";
import { env } from "@/lib/env";
import { setConnectionMode, setLyricsPolicy } from "@/lib/grok/mode";
import { getLyricsClient } from "@/lib/lyrics";
import { GATEWAY_SECRET_HEADER, PEER_HEADER, WAVESMITH_REQUEST_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";
import { checkServiceAddress } from "@/lib/providers/address";
import { LYRIC_SERVICES, SERVICE_IDS } from "@/lib/providers/catalog";
import { MAX_REPLY_CHARS } from "@/lib/grok/plan";
import { MAX_REPLY_BYTES } from "@/lib/providers/read-limited";
import { clearServiceKey, saveServiceKey, serviceKeyPath } from "@/lib/providers/keys";
import { getCustomAddress, setCustomAddress, setService, setServiceModel } from "@/lib/providers/service";
import { deleteSetting, listSettings } from "@/lib/settings/queries";
import { waitFor } from "./wait";

const KEY = "sk-test-do-not-leak-7Q4z";
const SONG = JSON.stringify({ lyrics: "[verse]\nRain\n[chorus]\nStay", bpm: 90, keyScale: "A minor" });

const fetchMock = vi.fn<typeof fetch>();
const serviceEnvNames = [...SERVICE_IDS.map((id) => LYRIC_SERVICES[id].keyEnv), "XAI_API_KEY"];

function answer(content: unknown, extra: Record<string, unknown> = {}, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop", ...extra }] }), {
    status,
  });
}

function select(id: (typeof SERVICE_IDS)[number], key: string | null = KEY): void {
  setConnectionMode("service");
  setService(id);
  if (key) saveServiceKey(id, key);
}

async function write(body: Record<string, unknown> = {}) {
  const res = await lyricsPOST(
    new Request("http://127.0.0.1:3000/api/lyrics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "a song about rain", ...body }),
    }),
  );
  const text = await res.text();
  expect(text).not.toContain(KEY);
  return { status: res.status, body: JSON.parse(text) as Record<string, string | null> };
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

async function patch(body: unknown, headers: Record<string, string> = macHeaders) {
  const res = await settingsPATCH(
    new Request(URL_SETTINGS, { method: "PATCH", headers, body: JSON.stringify(body) }),
  );
  return { status: res.status, text: await res.text() };
}

const logged = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));

beforeEach(() => {
  for (const name of serviceEnvNames) vi.stubEnv(name, "");
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("no stub for this call"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  expect(JSON.stringify(logged.map((spy) => spy.mock.calls))).not.toContain(KEY);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setConnectionMode("local");
  setLyricsPolicy("standard");
  setCustomAddress("");
  for (const id of SERVICE_IDS) {
    clearServiceKey(id);
    setServiceModel(id, "");
  }
});

describe("the request", () => {
  it.each([
    ["openai", "https://api.openai.com/v1/chat/completions"],
    ["gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"],
    ["openrouter", "https://openrouter.ai/api/v1/chat/completions"],
  ] as const)("%s gets the model, the messages and its own key, once", async (id, url) => {
    select(id);
    for (const other of SERVICE_IDS) if (other !== id) saveServiceKey(other, `other-key-${other}`);
    fetchMock.mockResolvedValueOnce(answer(SONG));
    const { status, body } = await write({ language: "ru", tags: ["ballad"] });
    expect(status).toBe(200);
    expect(body).toMatchObject({ source: "service", service: LYRIC_SERVICES[id].name, notice: null });
    expect(body.lyrics).toContain("[chorus]");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe(url);
    expect(init!.redirect).toBe("manual");
    expect(init!.signal).toBeInstanceOf(AbortSignal);
    expect(init!.headers).toEqual({ "Content-Type": "application/json", Authorization: `Bearer ${KEY}` });
    const sent = JSON.parse(init!.body as string) as { model: string; messages: Array<{ content: string }> };
    expect(Object.keys(sent).sort()).toEqual(["messages", "model"]);
    expect(sent.model).toBe(LYRIC_SERVICES[id].defaultModel);
    expect(sent.messages[0]!.content).toContain("Russian");
    expect(sent.messages[1]!.content).toContain("a song about rain");
  });

  it("uses the model the person typed, and an environment key before a saved one", async () => {
    select("openai", "saved-key-not-used");
    setServiceModel("openai", "my-model");
    vi.stubEnv("OPENAI_API_KEY", KEY);
    fetchMock.mockResolvedValueOnce(answer(SONG));
    await write();
    const init = fetchMock.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "my-model" });
  });

  it("sends no Authorization header to a server that has no key", async () => {
    select("custom", null);
    setCustomAddress("http://127.0.0.1:1234/v1");
    setServiceModel("custom", "local-model");
    fetchMock.mockResolvedValueOnce(answer(`<think>[verse] maybe {"</think>${SONG}`));
    expect((await write()).body.source).toBe("service");
    expect(fetchMock.mock.calls[0]![0]).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(new Headers(fetchMock.mock.calls[0]![1]!.headers).has("authorization")).toBe(false);
  });
});

describe("when it must not be called", () => {
  it("is off by default, even with every key set", async () => {
    setConnectionMode("local");
    setService("openai");
    for (const name of serviceEnvNames) vi.stubEnv(name, KEY);
    expect((await write()).body).toMatchObject({ source: "local", notice: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(SERVICE_IDS)("unrestricted lyrics keeps %s out", async (id) => {
    select(id);
    if (id === "custom") {
      setCustomAddress("http://127.0.0.1:1234/v1");
      setServiceModel("custom", "local-model");
    }
    setLyricsPolicy("unrestricted");
    const { body } = await write();
    expect(body.source).toBe("local");
    expect(body.notice).toBe(
      `Unrestricted lyrics stays on this machine — ${LYRIC_SERVICES[id].name} is not used.`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says what is missing, and does not borrow another service's key", async () => {
    select("openai", null);
    saveServiceKey("gemini", KEY);
    vi.stubEnv("XAI_API_KEY", KEY);
    const { body } = await write();
    expect(body.source).toBe("local");
    expect(body.notice).toMatch(/OpenAI is chosen, but no API key is set\. The local writer wrote/);
    select("custom", null);
    expect((await write()).body.notice).toMatch(/no address yet/);
    deleteSetting("lyric_service");
    expect((await write()).body.notice).toMatch(/none is chosen in Settings/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when it fails", () => {
  const refusal = { message: { content: null, refusal: "No." } };
  const cases: Array<[string, () => Promise<Response>, RegExp]> = [
    ["offline", () => Promise.reject(new TypeError("fetch failed")), /Couldn't get an answer from OpenAI/],
    [
      "a header error that quotes the key",
      () => Promise.reject(new TypeError(`"Bearer ${KEY}" is an invalid header value`)),
      /Couldn't get an answer/,
    ],
    ["a timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError")), /took too long/],
    [
      "a bad key, repeated back by the service",
      async () => new Response(JSON.stringify({ error: { message: `Incorrect API key: ${KEY}` } }), { status: 401 }),
      /OpenAI rejected the API key/,
    ],
    ["no credit", async () => new Response("{}", { status: 402 }), /no credit left/],
    ["403", async () => new Response("{}", { status: 403 }), /did not allow/],
    ["an unknown model", async () => new Response("{}", { status: 404 }), /Check the model name/],
    ["a limit", async () => new Response("{}", { status: 429 }), /rate or spending limit/],
    ["a server fault", async () => new Response("<html>", { status: 503 }), /had a problem/],
    [
      "an error in a list",
      async () => new Response(JSON.stringify([{ error: { message: "flagged by moderation" } }]), { status: 400 }),
      /declined/,
    ],
    [
      "an error inside a 200",
      async () => new Response(JSON.stringify({ error: { code: 402, message: "credits" } })),
      /no credit left/,
    ],
    ["a redirect", async () => new Response(null, { status: 307, headers: { location: "http://127.0.0.1:8001" } }), /another address/],
    ["a refusal in words", async () => answer("I can't help with that."), /declined this lyric request/],
    ["a refusal field", async () => answer(null, refusal), /declined/],
    ["a content filter", async () => answer("", { finish_reason: "content_filter" }), /declined/],
    ["a refusal with curly apostrophes", async () => answer("I’m sorry, but I can’t help with that."), /declined/],
    ["an answer that ended in an error", async () => answer("[verse]\nhalf a li", { finish_reason: "error" }), /not with lyrics/],
    ["half a song", async () => answer(SONG.slice(0, 30), { finish_reason: "length" }), /not with lyrics/],
    ["broken JSON", async () => answer('{"lyrics": "[verse]\\nRain'), /not with lyrics/],
    ["unfinished thinking", async () => answer("<think>[verse] maybe"), /not with lyrics/],
    ["nothing", async () => new Response(""), /not with lyrics/],
    ["a very long answer", async () => answer(`[verse]\n${"la ".repeat(MAX_REPLY_CHARS / 3)}`), /far more than a song/],
  ];

  it.each(cases)("%s is said plainly and the local writer takes over", async (_name, reply, words) => {
    select("openai");
    // Keys for the others are there to be misused.
    saveServiceKey("gemini", "gemini-key-000");
    vi.stubEnv("XAI_API_KEY", "xai-key-000");
    fetchMock.mockImplementationOnce(reply);
    const { status, body } = await write();
    expect(status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.lyrics).toContain("[verse]");
    expect(body.notice).toMatch(words);
    expect(body.notice).toMatch(/The local writer wrote these lyrics instead\.$/);
    // One request, to one company. No retry and no second service.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not claim a key was rejected when none was sent", async () => {
    select("custom", null);
    setCustomAddress("https://lyrics.example.test/v1");
    setServiceModel("custom", "m");
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    expect((await write()).body.notice).toMatch(/asks for an API key, and none is set/);
  });

  it("does not claim local lyrics when the local writer is off or fails too", async () => {
    select("openai");
    const local = getLyricsClient();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 401 }));
    const off = vi.spyOn(local, "available").mockResolvedValue(false);
    const first = await write();
    expect(first.status).toBe(503);
    expect(first.body.error).toMatch(/rejected the API key\. The local lyrics writer isn't running/);
    off.mockRestore();
    const broken = vi.spyOn(local, "generateLyrics").mockRejectedValue(new Error("Ollama error: HTTP 500"));
    const second = await write();
    expect(second.status).toBe(502);
    expect(second.body.error).toMatch(/rejected the API key\. .*didn't finish either/);
    broken.mockRestore();
  });

  it("refuses to send a key that cannot be a header", async () => {
    select("openai", null);
    vi.stubEnv("OPENAI_API_KEY", `${KEY}\nX-Other: 1`);
    expect((await write()).body.notice).toMatch(/a character a key can't have/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("what counts as lyrics", () => {
  it.each([
    ["plain tagged lyrics", "[verse]\nI can't let you go tonight\n[chorus]\nI won't, I cannot write it down\nHold on"],
    ["JSON with real line breaks in it", '{"lyrics": "[verse]\nI can\'t let you go tonight\n[chorus]\nHold on", "bpm": 90}'],
    [
      "a line before fenced JSON",
      `Here is your song:\n\`\`\`json\n${JSON.stringify({ lyrics: "[verse]\nI can't let you go tonight\n[chorus]\nHold on" })}\n\`\`\`\nEnjoy {it}!`,
    ],
    ["a line before plain lyrics", "Here you go:\n\n[verse]\nI can't let you go tonight\n[chorus]\nHold on"],
  ])("%s that say \"I can't\" are kept, not taken for a refusal", async (_name, content) => {
    select("openai");
    fetchMock.mockResolvedValueOnce(answer(content));
    const { body } = await write();
    expect(body.source).toBe("service");
    expect(body.notice).toBeNull();
    expect(body.lyrics).toMatch(/^\[verse\]\nI can't let you go tonight\n/);
    expect(body.lyrics).not.toMatch(/[{}`]|"lyrics"|Here/);
  });

  it.each([
    ["an apology", "I'm sorry, but this request is not something I'm comfortable with.\n\nPerhaps a gentler theme would suit you."],
    ["a block notice", "This content was blocked.\nSee our usage policy."],
    ["an HTML page", "<html>\n<h1>Access denied</h1>\n</html>"],
    ["a song", "I can't help falling in love\nWith you tonight\nWith you tonight"],
  ])("untagged text is not used, and is not called declined: %s", async (_name, lyrics) => {
    select("custom");
    setCustomAddress("http://127.0.0.1:1234/v1");
    setServiceModel("custom", "m");
    fetchMock.mockResolvedValueOnce(answer(JSON.stringify({ lyrics })));
    const { body } = await write();
    expect(body.source).toBe("local");
    expect(body.lyrics).not.toContain(lyrics);
    expect(body.notice).toBe(
      "Your custom service answered, but not with lyrics Wavesmith can use. The local writer wrote these lyrics instead.",
    );
  });

  it.each([null, undefined, "stop"])("finish_reason %s keeps tagged lyrics, unlike untagged ones", async (finish_reason) => {
    select("openai");
    fetchMock.mockResolvedValueOnce(answer(SONG, { finish_reason }));
    expect((await write()).body).toMatchObject({ source: "service", notice: null, lyrics: "[verse]\nRain\n[chorus]\nStay" });
  });

  it("drops control and direction characters and keeps every language", async () => {
    select("openai");
    const words = "Ни́ночь\nمی‌روم\n愛してる\n👩‍🎤 naïve";
    const lyrics = `[verse]\r\n\u0000\u001b[31m\u202e${words}\u2066\u0007`;
    fetchMock.mockResolvedValueOnce(answer(JSON.stringify({ lyrics, styleTags: ["po\u0000p"] })));
    const { body } = await write();
    expect(body.lyrics).toBe(`[verse]\n[31m${words}`);
    expect(body.plan).toMatchObject({ styleTags: ["pop"] });
  });
});

describe("a request nobody waits for", () => {
  const ask = (signal: AbortSignal) =>
    lyricsPOST(
      new Request("http://127.0.0.1:3000/api/lyrics", {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "a song about rain" }),
      }),
    );
  /** Answers only when its request is aborted, like a slow service. */
  const hang = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    });

  function hosted(mode: "service" | "grok") {
    select("openai");
    vi.stubEnv("XAI_API_KEY", KEY);
    setConnectionMode(mode);
  }

  it.each(["service", "grok"] as const)("abandoned while waiting in line, it never reaches %s", async (mode) => {
    hosted(mode);
    let finishFirst: (res: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)));
    const first = ask(new AbortController().signal);
    const gone = new AbortController();
    const second = ask(gone.signal);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    gone.abort();
    finishFirst(answer(SONG));
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["service", "grok"] as const)("abandoned while running, the call to %s is stopped", async (mode) => {
    hosted(mode);
    fetchMock.mockImplementationOnce(hang);
    const local = vi.spyOn(getLyricsClient(), "generateLyrics");
    const gone = new AbortController();
    const pending = ask(gone.signal);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    gone.abort();
    expect((await pending).status).toBe(499);
    expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    // The local writer is not started for nobody either.
    expect(local).not.toHaveBeenCalled();
    local.mockRestore();
    // The line moves on.
    fetchMock.mockResolvedValueOnce(answer(SONG));
    expect((await ask(new AbortController().signal)).status).toBe(200);
  });
});

describe("real sockets on 127.0.0.1", () => {
  async function listen(handler: http.RequestListener): Promise<{ port: number; close: () => void }> {
    const server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
      port: (server.address() as AddressInfo).port,
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    };
  }
  function useServer(port: number): void {
    vi.unstubAllGlobals();
    select("custom");
    setCustomAddress(`http://127.0.0.1:${port}/v1`);
    setServiceModel("custom", "m");
  }

  it("does not follow a redirect to another local port", async () => {
    const hits: string[] = [];
    const inner = await listen((req, res) => {
      hits.push(req.url ?? "");
      res.end(SONG);
    });
    const outer = await listen((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${inner.port}/release_task` }).end();
    });
    try {
      useServer(outer.port);
      const { body } = await write();
      expect(body.source).toBe("local");
      expect(body.notice).toMatch(/another address, so Wavesmith stopped/);
      expect(hits).toEqual([]);
    } finally {
      outer.close();
      inner.close();
    }
  });

  it("stops reading a reply that does not end", async () => {
    let sent = 0;
    const server = await listen((_req, res) => {
      const chunk = Buffer.alloc(64 * 1024, "a");
      const push = () => {
        while (!res.destroyed && sent < MAX_REPLY_BYTES * 40) {
          sent += chunk.length;
          if (!res.write(chunk)) return void res.once("drain", push);
        }
      };
      push();
    });
    try {
      useServer(server.port);
      expect((await write()).body.notice).toMatch(/far more than a song/);
      expect(sent).toBeLessThan(MAX_REPLY_BYTES * 40);
    } finally {
      server.close();
    }
  });
});

describe("custom addresses", () => {
  it.each([
    ["https://lyrics.example.com/v1/", "https://lyrics.example.com/v1"],
    ["https://lyrics.example.com/v1/chat/completions", "https://lyrics.example.com/v1"],
    ["http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1"],
    ["http://localhost:8080", "http://localhost:8080"],
    ["http://[::1]:8080/v1", "http://[::1]:8080/v1"],
    ["https://192.168.1.20:8443/v1", "https://192.168.1.20:8443/v1"],
    ["http://127.0.0.1:11434/v1", "http://127.0.0.1:11434/v1"],
  ])("accepts %s", (raw, url) => {
    expect(checkServiceAddress(raw)).toEqual({ ok: true, url });
  });

  it.each([
    ["not an address", /not a web address/],
    ["file:///etc/passwd", /https:\/\/ or http:\/\//],
    ["ftp://example.com", /https:\/\/ or http:\/\//],
    ["javascript:alert(1)", /https:\/\/ or http:\/\//],
    ["https://user:pass@example.com/v1", /without a password/],
    ["https://example.com/v1?key=abc", /without a password/],
    ["http://example.com/v1", /Use https/],
    ["http://192.168.1.20:1234/v1", /Use https/],
    ["http://100.64.0.8:8787", /Use https/],
    ["http://127.0.0.1.example.com:8001", /Use https/],
    ["http://localhost.:8001", /Use https/],
    ["http://127.0.0.1:8001", /belongs to Wavesmith/],
    ["https://localhost:8001/v1", /belongs to Wavesmith/],
    ["http://2130706433:8001/v1", /belongs to Wavesmith/],
    ["http://127.0.0.1:8787/api", /belongs to Wavesmith/],
    ["http://[::1]:3000/api/generate", /belongs to Wavesmith/],
    ["https://169.254.169.254/latest", /reserved/],
    ["http://0.0.0.0:8001", /reserved/],
    ["https://[::ffff:169.254.169.254]/latest", /reserved/],
    ["https://[64:ff9b::169.254.169.254]/latest", /reserved/],
    ["https://[::ffff:0.0.0.0]/v1", /reserved/],
    ["https://[fe80::1]/v1", /reserved/],
    ["https://[::ffff:127.0.0.1]:8001/v1", /belongs to Wavesmith/],
    ["http://[::ffff:192.168.1.20]:1234/v1", /Use https/],
  ])("refuses %s", (raw, why) => {
    const result = checkServiceAddress(raw);
    expect(result.ok ? "accepted" : result.reason).toMatch(why);
  });

  it("refuses the ports Wavesmith was moved to, also after the address was saved", async () => {
    vi.stubEnv("PHONE_PORT", "9001");
    expect(checkServiceAddress("http://127.0.0.1:9001").ok).toBe(false);
    expect(checkServiceAddress("http://127.0.0.1:3111", 3111).ok).toBe(false);
    select("custom");
    setCustomAddress("http://127.0.0.1:9002/v1");
    setServiceModel("custom", "m");
    vi.stubEnv("PORT", "9002");
    expect((await write()).body.notice).toMatch(/can't be used\. Port 9002 belongs to Wavesmith/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("settings", () => {
  it("saves a key in a private file and shows only its last four characters", async () => {
    fs.writeFileSync(serviceKeyPath("openai"), "old", { mode: 0o644 });
    const saved = await patch({
      connectionMode: "service",
      lyricService: "openai",
      serviceSetup: { service: "openai", apiKey: KEY },
    });
    expect(saved).toEqual({ status: 200, text: JSON.stringify({ ok: true, keyRemoved: false }) });
    expect(fs.readFileSync(serviceKeyPath("openai"), "utf8").trim()).toBe(KEY);
    expect(fs.statSync(serviceKeyPath("openai")).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(env.dataDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    const settings = await (await settingsGET(new Request(URL_SETTINGS, { headers: macHeaders }))).text();
    const parsed = JSON.parse(settings) as {
      connection: { service: { configured: boolean; setups: { openai: Record<string, unknown> } } };
    };
    expect(parsed.connection.service.configured).toBe(true);
    expect(parsed.connection.service.setups.openai).toMatchObject({
      key: { source: "file", lastFour: "7Q4z", saved: { lastFour: "7Q4z" } },
    });

    const health = await (await healthGET(new Request(URL_SETTINGS, { headers: macHeaders }))).text();
    const library = await (await exportGET()).text();
    for (const text of [settings, health, library, JSON.stringify(listSettings())]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(KEY.slice(0, 12));
    }
    // Not in the database file either, including its write-ahead log.
    for (const name of fs.readdirSync(env.dataDir).filter((file) => file.startsWith("wavesmith.db"))) {
      expect(fs.readFileSync(path.join(env.dataDir, name)).includes(KEY)).toBe(false);
    }

    await patch({ serviceSetup: { service: "openai", clearApiKey: true } });
    expect(fs.existsSync(serviceKeyPath("openai"))).toBe(false);
  });

  it("does not hint at a short key", async () => {
    saveServiceKey("custom", "pass-9Zq8");
    const text = await (await settingsGET(new Request(URL_SETTINGS, { headers: macHeaders }))).text();
    expect(text).not.toContain("9Zq8");
  });

  it("refuses bad input without repeating the key or saving anything", async () => {
    const bad = [
      { serviceSetup: { service: "openai", apiKey: `${KEY} ${KEY}` } },
      { serviceSetup: { service: "openai", apiKey: KEY, extra: 1 } },
      { serviceSetup: { service: "nobody", apiKey: KEY } },
      { serviceSetup: { service: "openai", apiKey: KEY, address: "https://evil.example.com/v1" } },
      { serviceSetup: { service: "custom", apiKey: KEY, address: "http://127.0.0.1:3000" } },
      { lyricService: "nobody" },
    ];
    for (const body of bad) {
      const { status, text } = await patch(body);
      expect(status).toBe(400);
      expect(text).not.toContain(KEY);
    }
    expect(SERVICE_IDS.filter((id) => fs.existsSync(serviceKeyPath(id)))).toEqual([]);
    expect(getCustomAddress()).toBe("");
  });

  it("shows a saved key that is not in use, also behind an environment key", async () => {
    saveServiceKey("openai", KEY);
    vi.stubEnv("OPENAI_API_KEY", "env-key-000000-AbCd");
    const seen = JSON.parse(
      await (await settingsGET(new Request(URL_SETTINGS, { headers: macHeaders }))).text(),
    ) as { connection: { mode: string; service: { setups: { openai: { key: unknown } } } } };
    expect(seen.connection.mode).toBe("local");
    expect(seen.connection.service.setups.openai.key).toEqual({
      source: "env",
      lastFour: "AbCd",
      saved: { lastFour: "7Q4z" },
    });
  });

  it("removes a custom key when the address moves to another server", async () => {
    const at = (address: string) => patch({ serviceSetup: { service: "custom", address } });
    await patch({ serviceSetup: { service: "custom", address: "https://one.example.com/v1", apiKey: KEY } });
    expect(JSON.parse((await at("https://one.example.com/v2")).text)).toMatchObject({ keyRemoved: false });
    expect(fs.existsSync(serviceKeyPath("custom"))).toBe(true);
    expect(JSON.parse((await at("https://two.example.com/v1")).text)).toMatchObject({ keyRemoved: true });
    expect(fs.existsSync(serviceKeyPath("custom"))).toBe(false);
  });

  it("lets a phone use the service but not see or change its setup", async () => {
    select("custom");
    setCustomAddress("https://private.example.com/v1");
    setServiceModel("custom", "secret-model");
    const seen = await (await settingsGET(new Request(URL_SETTINGS, { headers: phoneHeaders }))).text();
    expect(JSON.parse(seen)).toMatchObject({
      client: "phone",
      connection: { service: { id: "custom", name: "your custom service", configured: true } },
    });
    for (const hidden of [KEY, "7Q4z", "private.example.com", "secret-model"]) expect(seen).not.toContain(hidden);

    const denied = await patch(
      { lyricService: "openai", serviceSetup: { service: "custom", address: "https://evil.example.com/v1" } },
      phoneHeaders,
    );
    expect(denied.status).toBe(403);
    expect(getCustomAddress()).toBe("https://private.example.com/v1");
  });
});
