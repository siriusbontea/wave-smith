/**
 * Improve description and Suggest titles: who is asked, what is sent, and what
 * is done with a bad answer. fetch is stubbed; no request leaves this computer.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as assistPOST } from "@/app/api/assist/route";
import { POST as enhancePOST } from "@/app/api/enhance/route";
import { POST as lyricsPOST } from "@/app/api/lyrics/route";
import { alignLyrics } from "@/lib/audio/align";
import { fetchJobs } from "@/lib/client/api";
import { getEngineClient } from "@/lib/engine";
import { EngineOfflineError } from "@/lib/engine/types";
import { env } from "@/lib/env";
import { type ConnectionMode, setConnectionMode, setLyricsPolicy } from "@/lib/grok/mode";
import { MAX_REPLY_CHARS } from "@/lib/grok/plan";
import { getLyricsClient } from "@/lib/lyrics";
import { readDescription, readTitles } from "@/lib/lyrics/tasks";
import { TIME_SIGNATURES } from "@/lib/music";
import { MAX_REPLY_BYTES } from "@/lib/providers/read-limited";
import { clearServiceKey, saveServiceKey } from "@/lib/providers/keys";
import { setService } from "@/lib/providers/service";
import { waitFor } from "./wait";

const KEY = "sk-test-do-not-leak-2Vx9";
const DESCRIBE = { task: "describe", idea: "a song about rain" };
const TITLES = { task: "titles", prompt: "slow piano", lyrics: "[verse]\nRain on the window" };
const BETTER = "Rain, slow piano ballad, soft voice";
const fetchMock = vi.fn<typeof fetch>();

const answer = (content: unknown, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop", ...extra }] }));

async function ask(body: unknown, signal?: AbortSignal) {
  const res = await assistPOST(
    new Request("http://127.0.0.1:3000/api/assist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }),
  );
  const text = await res.text();
  expect(text).not.toContain(KEY);
  return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
}

beforeEach(() => {
  for (const name of ["OPENAI_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY"]) vi.stubEnv(name, "");
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("no stub for this call"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setConnectionMode("local");
  setLyricsPolicy("standard");
  clearServiceKey("openai");
  clearServiceKey("gemini");
});

function useOpenAi(): void {
  setConnectionMode("service");
  setService("openai");
  saveServiceKey("openai", KEY);
}

describe("who is asked", () => {
  it("the service that was chosen, once, with only what the page says is sent", async () => {
    useOpenAi();
    fetchMock.mockResolvedValueOnce(answer(JSON.stringify({ description: BETTER })));
    expect(await ask({ ...DESCRIBE, instrumental: true })).toEqual({
      status: 200,
      body: { description: BETTER, source: "service", notice: null },
    });
    fetchMock.mockResolvedValueOnce(answer(JSON.stringify({ titles: ["Rain", "Window"] })));
    expect((await ask(TITLES)).body).toEqual({ titles: ["Rain", "Window"], source: "service", notice: null });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [described, titled] = fetchMock.mock.calls.map(([url, init]) => {
      expect(url).toBe("https://api.openai.com/v1/chat/completions");
      return (JSON.parse(init!.body as string) as { messages: Array<{ content: string }> }).messages.map((m) => m.content);
    });
    expect(described![1]).toBe("Idea: a song about rain\nThis is an instrumental: describe no voice and no words.");
    expect(titled![1]).toBe("Song description: slow piano\n\nLyrics:\n[verse]\nRain on the window");
  });

  it("Grok with a key, and then only Grok", async () => {
    setConnectionMode("grok");
    saveServiceKey("openai", KEY);
    vi.stubEnv("XAI_API_KEY", "xai-key-000");
    fetchMock.mockResolvedValueOnce(answer(JSON.stringify({ description: BETTER })));
    expect((await ask(DESCRIBE)).body).toEqual({ description: BETTER, source: "grok", notice: null });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([expect.stringMatching(/^https:\/\/api\.x\.ai\//)]);
  });

  it("the Grok subscription through its own program, without the API", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-grok-"));
    const bin = path.join(dir, "grok");
    const say = (text: string) => {
      const reply = JSON.stringify({ text, stopReason: "end_turn" });
      fs.writeFileSync(
        bin,
        `#!${process.execPath}\nconsole.log(process.argv.includes("--version") ? "grok 1.0.77" : ${JSON.stringify(reply)});\n`,
        { mode: 0o755 },
      );
    };
    try {
      setConnectionMode("grok-subscription");
      vi.stubEnv("GROK_BIN", bin);
      vi.stubEnv("XAI_API_KEY", "xai-key-000");
      say(JSON.stringify({ description: BETTER }));
      expect((await ask(DESCRIBE)).body).toEqual({ description: BETTER, source: "grok-subscription", notice: null });
      say("Sure, here is a description.");
      expect((await ask(DESCRIBE)).body.notice).toBe(
        "Grok Build didn't return a description. The local writer wrote this description instead.",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["grok", "grok-subscription", "service"] as ConnectionMode[])(
    "Unrestricted lyrics keeps %s out, and says so",
    async (mode) => {
      useOpenAi();
      setConnectionMode(mode);
      setLyricsPolicy("unrestricted");
      vi.stubEnv("XAI_API_KEY", "xai-key-000");
      vi.stubEnv("GROK_BIN", "/no/such/grok");
      const { body } = await ask(DESCRIBE);
      const name = mode === "service" ? "OpenAI" : "Grok";
      expect(body).toMatchObject({ source: "local", notice: `Unrestricted lyrics stays on this machine — ${name} is not used.` });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("nobody outside with Local only, whatever keys there are", async () => {
    useOpenAi();
    setConnectionMode("local");
    vi.stubEnv("XAI_API_KEY", "xai-key-000");
    for (const task of [DESCRIBE, TITLES]) expect((await ask(task)).body).toMatchObject({ source: "local", notice: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when it fails", () => {
  const cases: Array<[string, () => Promise<Response>, string]> = [
    ["a bad key", async () => new Response(JSON.stringify({ error: { message: `bad ${KEY}` } }), { status: 401 }), "OpenAI rejected the API key."],
    ["a limit", async () => new Response("{}", { status: 429 }), "OpenAI says you have reached a rate or spending limit."],
    ["a refusal", async () => answer("I'm sorry, but I can't help with that."), "OpenAI declined this request under its own rules."],
    ["a refusal in the right shape", async () => answer(JSON.stringify({ description: "I can't help with that request." })), "OpenAI declined this request under its own rules."],
    ["an apology", async () => answer("I would rather not.\nTry a gentler theme."), "OpenAI answered, but not with a description Wavesmith can use."],
    ["an error page", async () => answer("<html><h1>Denied</h1></html>"), "OpenAI answered, but not with a description Wavesmith can use."],
    ["half an answer", async () => answer('{"description": "rain, sl', { finish_reason: "length" }), "OpenAI answered, but not with a description Wavesmith can use."],
    ["a long answer", async () => answer("x".repeat(MAX_REPLY_CHARS + 1)), "OpenAI sent far more than a description, so Wavesmith stopped reading."],
    ["an endless answer", async () => new Response("x".repeat(MAX_REPLY_BYTES + 1)), "OpenAI sent far more than a description, so Wavesmith stopped reading."],
  ];
  it.each(cases)("%s: said plainly, asked once, then the local writer", async (_name, reply, reason) => {
    useOpenAi();
    // Keys for the others are there to be misused.
    saveServiceKey("gemini", "gemini-key-000");
    vi.stubEnv("XAI_API_KEY", "xai-key-000");
    fetchMock.mockImplementationOnce(reply);
    const { status, body } = await ask(DESCRIBE);
    expect(status).toBe(200);
    expect(body).toMatchObject({ source: "local", notice: `${reason} The local writer wrote this description instead.` });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("Grok's failures are said for the job that was asked", async () => {
    setConnectionMode("grok");
    expect((await ask(TITLES)).body.notice).toBe(
      "Grok hybrid is on, but no API key is set. The local writer suggested these titles instead.",
    );
    vi.stubEnv("XAI_API_KEY", "xai-key-000");
    fetchMock.mockResolvedValueOnce(answer("no titles today"));
    expect((await ask(TITLES)).body.notice).toBe(
      "Grok answered, but not with titles Wavesmith can use. The local writer suggested these titles instead.",
    );
    fetchMock.mockResolvedValueOnce(new Response("x".repeat(MAX_REPLY_BYTES + 1)));
    expect((await ask(TITLES)).body).toMatchObject({ source: "local" });
    setConnectionMode("grok-subscription");
    vi.stubEnv("GROK_BIN", "grok");
    const { body } = await ask(TITLES);
    expect(body.notice).toMatch(/^GROK_BIN must be an absolute path.* The local writer suggested these titles instead\.$/);
  });

  it("does not claim a result when the local writer cannot help", async () => {
    const local = getLyricsClient();
    const off = vi.spyOn(local, "available").mockResolvedValue(false);
    expect(await ask(DESCRIBE)).toMatchObject({ status: 503, body: { error: expect.stringMatching(/^The local writer isn't available, so nothing was written/) as string } });
    useOpenAi();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 402 }));
    expect((await ask(DESCRIBE)).body).toEqual({
      error: "OpenAI says the account has no credit left. The local writer isn't available either, so nothing was written.",
    });
    off.mockRestore();
    vi.spyOn(local, "write").mockRejectedValue(new Error("Ollama error: HTTP 500"));
    expect(await ask(DESCRIBE)).toEqual({
      status: 502,
      body: { error: "OpenAI says the account has no credit left. The local writer was tried next and didn't manage it either." },
    });
    setConnectionMode("local");
    expect((await ask(DESCRIBE)).body.error).toBe("The local writer didn't finish. Try again.");
    vi.spyOn(local, "write").mockResolvedValue("Sure! Rain and piano.");
    expect((await ask(DESCRIBE)).body.error).toBe("The local writer answered, but not with a description Wavesmith can use. Try again.");
  });
});

describe("a request nobody waits for", () => {
  it("is not sent when its turn comes, and stands in one line with lyrics", async () => {
    useOpenAi();
    let release: (res: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const lyrics = lyricsPOST(
      new Request("http://127.0.0.1:3000/api/lyrics", { method: "POST", body: JSON.stringify({ prompt: "rain" }) }),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const left = new AbortController();
    const waiting = ask(DESCRIBE, left.signal);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    left.abort();
    release(answer(JSON.stringify({ lyrics: "[verse]\nRain" })));
    expect((await lyrics).status).toBe(200);
    expect((await waiting).status).toBe(499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is stopped while it runs, and the local writer does not start", async () => {
    useOpenAi();
    const write = vi.spyOn(getLyricsClient(), "write");
    fetchMock.mockImplementationOnce(
      (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("x", "AbortError")))),
    );
    const left = new AbortController();
    const running = ask(DESCRIBE, left.signal);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    left.abort();
    expect((await running).status).toBe(499);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("reading an answer", () => {
  it("finds the object, and cleans what is in it", () => {
    expect(readDescription(`<think>{"description":"no"}</think>Here:\n\`\`\`json\n{"description": "\\"Rain,\\u0000 \\u202eslow\\n piano\\""}\n\`\`\``)).toBe("Rain, slow piano");
    expect(readTitles(JSON.stringify({ titles: ["“Rain”", "rain", 7, "", "x".repeat(81), "Дождь", "a\nb", "3", "4", "5"] }))).toEqual(["Rain", "Дождь", "a b", "3", "4"]);
  });

  it.each(["", "Rain", "{}", '{"description": 3}', '{"description": " "}', "<think>{\"description\":\"half", JSON.stringify({ description: "x".repeat(2001) })])(
    "does not take %j for a description",
    (raw) => expect(() => readDescription(raw)).toThrow(),
  );

  it.each([
    "I cannot rewrite this because it contains explicit content.",
    "I’m sorry, but I can’t describe that. Try a gentler theme.",
    "I can't help with that request.",
    "I can't help with that.",
    "Unfortunately, this request violates the content policy.",
    "I won't be able to rewrite this description as it is too explicit.",
    "I must decline. Please try something else!",
    "<b>Denied</b>",
    "\u200b\u3164\u2800",
  ])("does not take what a writer says about itself for a description: %s", (words) => {
    expect(() => readDescription(JSON.stringify({ description: words }), "a rude song")).toThrow();
  });

  it.each([
    "I can't help falling for you, slow 50s ballad, upright bass",
    "We can't continue like this, breakup ballad, piano",
    "Can't describe how much I miss you, soul, warm organ",
    "I can't write a love song about you, soft piano",
    "I can't describe this because it hurts, slow waltz",
    "Sorry, I can't describe this feeling. Sparse guitar, close voice",
    "I can't help it. I love you. Doo-wop, handclaps",
    "[Dark trap], 808s",
    "<3 bedroom pop, soft drums",
  ])("a love song that sounds like a refusal is a description: %s", (words) => {
    expect(readDescription(JSON.stringify({ description: words }), "missing you")).toBe(words);
  });

  it.each([
    ["I can't sleep without you, slow soul ballad, warm organ", "missing you"],
    ["Sorry, I was wrong, apology song, soft piano", "an apology"],
    ["I can't write another love song, tired waltz, upright bass", "I can't write another love song"],
    ["The theme is loss. Sparse guitar, close voice", "loss"],
  ])("still takes: %s", (words, idea) => {
    expect(readDescription(JSON.stringify({ description: words }), idea)).toBe(words);
  });

  it("offers no title that cannot be seen", () => {
    const blank = ["\u200b", "\u3164", "\u115f\u1160", "\uffa0", "\u2800", "\u00ad", "\u0301", " \u2060 "];
    expect(readTitles(JSON.stringify({ titles: [...blank, "Rain", "Ra\u200bin", "雨"] }))).toEqual(["Rain", "雨"]);
    expect(() => readTitles(JSON.stringify({ titles: blank }))).toThrow();
  });

  it("is quick on the worst text", () => {
    const fill = (piece: string) => piece.repeat(Math.floor(MAX_REPLY_CHARS / piece.length));
    const worst = ["{", '{"', '{"description":"', " ", "\n", '"', "I can't ", "sorry, ", "I'm ", ". ", "<think>", "\\"].flatMap((piece) => [
      fill(piece),
      JSON.stringify({ description: fill(piece).slice(0, 14_000), titles: Array(400).fill(fill(piece).slice(0, 30)) }),
    ]);
    // The work of this process, not the clock: another busy program must not count.
    const started = process.cpuUsage();
    for (const text of worst) {
      for (const read of [readDescription, readTitles]) {
        try {
          read(text);
        } catch {
          // Only the time matters.
        }
      }
    }
    expect(process.cpuUsage(started).user / 1000).toBeLessThan(1500);
  });
});

it("refuses unknown fields, unknown tasks and an empty song", async () => {
  for (const body of [{ ...DESCRIBE, model: "x" }, { task: "poem", idea: "x" }, { task: "describe", idea: " " }, { task: "titles" }, { task: "describe", idea: "x".repeat(2001) }]) {
    expect((await ask(body)).status).toBe(400);
  }
});

it("a stopped engine is said without naming a developer script", async () => {
  vi.spyOn(getEngineClient(), "enhance").mockRejectedValue(new EngineOfflineError());
  const res = await enhancePOST(new Request("http://127.0.0.1:3000/api/enhance", { method: "POST", body: JSON.stringify({ prompt: "x" }) }));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "The music engine is not running. On the computer, type wavesmith stop, then wavesmith start." });
});

it("a page of the app that is not there says how to restart it", async () => {
  fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 404 }));
  await expect(fetchJobs()).rejects.toThrow(
    "It may not be running properly. On the computer, type wavesmith stop, then wavesmith start. Then reload this page.",
  );
});

it("a missing file for timing lyrics is said with who can fix it", async () => {
  const mock = env.MOCK_ENGINE;
  const python = env.ALIGN_PYTHON;
  env.MOCK_ENGINE = false;
  env.ALIGN_PYTHON = process.execPath;
  const real = fs.existsSync;
  vi.spyOn(fs, "existsSync").mockImplementation((file) => !String(file).endsWith("align_lyrics.py") && real(file));
  try {
    await expect(alignLyrics({ audioAbs: "/none", lyrics: "x", language: "en", durationS: 1 })).rejects.toThrow(
      /^Timing lyrics needs a tool that is not installed\. On the computer, stop Wavesmith and run its installer again\. The Guide shows how\. A file of Wavesmith itself is missing/,
    );
  } finally {
    env.MOCK_ENGINE = mock;
    env.ALIGN_PYTHON = python;
  }
});

it("a time signature has the metre people read", () => {
  expect(TIME_SIGNATURES.map((t) => `${t.value}=${t.label}`)).toEqual(["2=2/4", "3=3/4", "4=4/4", "6=6/8"]);
});
