/**
 * Grok hybrid lyrics: plan parsing, and the route's fallback when the key is
 * missing, the call fails, the model refuses, or unrestricted mode is on.
 * Offline local lyrics stay the default. No network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as lyricsPOST } from "@/app/api/lyrics/route";
import { setConnectionMode, setLyricsPolicy } from "@/lib/grok/mode";
import { buildGrokMessages, MAX_REPLY_CHARS, parseGrokPlan, GrokRefusalError } from "@/lib/grok/plan";

function lyricsRequest(body: unknown): Request {
  return new Request("http://localhost/api/lyrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  delete process.env.XAI_API_KEY;
  setConnectionMode("local");
  setLyricsPolicy("standard");
  vi.unstubAllGlobals();
});

describe("parseGrokPlan", () => {
  it("reads a JSON plan and keeps the language request in the prompt", () => {
    const messages = buildGrokMessages({ prompt: "a lullaby", language: "es" });
    expect(messages[1]!.content).toContain("es");
    expect(messages[0]!.content).toContain("Spanish");
    const plan = parseGrokPlan(
      "```json\n" +
        JSON.stringify({
          lyrics: "[verse]\nDuerme\n[chorus]\nYa",
          sections: ["verse", "chorus"],
          bpm: 72,
          keyScale: "D major",
          timeSignature: "4/4",
          styleTags: ["lullaby"],
          structure: "verse-chorus",
        }) +
        "\n```",
    );
    expect(plan.lyrics).toContain("[chorus]");
    expect(plan.bpm).toBe(72);
    expect(plan.timeSignature).toBe("4");
    expect(plan.keyScale).toBe("D major");
  });

  it("treats a refusal as a refusal, not as lyrics", () => {
    expect(() => parseGrokPlan("I can't help with that request.")).toThrow(GrokRefusalError);
  });
});

describe("a reply built to stall the parser", () => {
  const fill = (start: string, part: string, end = "x") => {
    const room = MAX_REPLY_CHARS - start.length - end.length;
    return start + part.repeat(Math.floor(room / part.length)) + end;
  };
  it.each([
    ["a fence and spaces", "```" + " ".repeat(29_900) + "x"],
    ["a fence and spaces at the cap", fill("```", " ")],
    ["a json fence, a brace and spaces", fill("```json\n{", " ")],
    ["line breaks", fill("```", "\n")],
    ["fences", fill("", "```", "")],
    ["open braces", fill("", "{")],
    ["open braces and quotes", fill("", '{"')],
    ["small objects", fill("", '{"a":1}')],
    ["brackets", fill("", "[")],
    ["nested lists", fill('{"lyrics":', "[", "}")],
    ["tag starts", fill("", "[verse")],
    ["tag markers", fill("", "*_#> ")],
    ["backslashes in a string", fill('{"lyrics":"', "\\")],
    ["the word lyrics and spaces", fill("", `"lyrics"${" ".repeat(90)}`)],
    ["refusal starts", fill("", "i can't ")],
    ["a tag line, then spaces", fill("[verse", " ")],
    ["spaces before a tag", fill("", " ", "[verse]")],
    ["control characters", fill("", "\u0000\u202e")],
  ])("does not stall on %s", (_name, reply) => {
    expect(reply.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
    // The work of this process, not the clock: another busy program must not count.
    const started = process.cpuUsage();
    try {
      parseGrokPlan(reply);
    } catch {
      // Whether it is a song does not matter here, only the time.
    }
    expect(process.cpuUsage(started).user / 1000).toBeLessThan(250);
  });

  it("does not stall on a reply over the cap, and does not read it", () => {
    expect(() => parseGrokPlan("```" + " ".repeat(5_000_000) + "x")).toThrow(/longer than a song/);
  });
});

describe("a refusal or a song", () => {
  it.each([
    "I'm sorry, but I can't help with that.",
    "I’m sorry, but I can’t help with that.",
    "I can't write a [verse] about that.",
    "I won't be able to write this song.",
    "That goes against my guidelines.",
    '{"lyrics": "I cannot create explicit lyrics."}',
    '{"error": "I’m unable to assist with this request."}',
    "I'm sorry. I can't help with that request. It goes against my guidelines.",
  ])("%s is a refusal", (reply) => {
    expect(() => parseGrokPlan(reply)).toThrow(GrokRefusalError);
  });

  it("a failure that is not a refusal is not called one", () => {
    for (const reply of ["Sure! What is the song about?", "I can't wait to hear it!", '{"lyrics": "[verse]\nRain']) {
      expect(() => parseGrokPlan(reply)).toThrow(/structured lyrics/);
    }
  });

  const apology = "I can't write this song because it goes against my guidelines. ";
  it.each([
    ["an apology", "I'm sorry, but this request is not something I'm comfortable with.\n\nPerhaps a gentler theme would suit you."],
    ["a long apology", `${apology.repeat(15)}\nPlease try another idea.`],
    ["a block notice", "This content was blocked.\nSee our usage policy."],
    ["an HTML page", "<html>\n<body>\n<h1>502 Bad Gateway</h1>\n</body>\n</html>"],
    ["a song", "I can't help falling in love\nWith you tonight\nWith you tonight"],
    ["another song", "I won't write another letter\nI won't call you home"],
    ["one line of a song", "I can't help falling in love with you"],
    ["one more line of a song", "I can't write this song without you."],
  ])("untagged text in a plan is neither lyrics nor a refusal: %s", (_name, lyrics) => {
    for (const reply of [JSON.stringify({ lyrics, bpm: 90 }), lyrics]) {
      let caught: unknown;
      try {
        parseGrokPlan(reply);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(GrokRefusalError);
    }
  });

  it("keeps the song when another field has the wrong type", () => {
    const plan = parseGrokPlan(JSON.stringify({ lyrics: "[verse]\nI can't stay", bpm: "90", styleTags: "pop" }));
    expect(plan).toMatchObject({ lyrics: "[verse]\nI can't stay", bpm: null, styleTags: [], sections: ["verse"] });
  });
});

describe("POST /api/lyrics", () => {
  it("stays local when hybrid is off, even if a key is set", async () => {
    process.env.XAI_API_KEY = "secret";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await lyricsPOST(lyricsRequest({ prompt: "offline song" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; lyrics: string; notice: string | null };
    expect(body.source).toBe("local");
    expect(body.lyrics).toContain("[verse]");
    expect(body.notice).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses Grok in hybrid mode and passes the language", async () => {
    process.env.XAI_API_KEY = "secret";
    setConnectionMode("grok");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  lyrics: "[verse]\nДождь\n[chorus]\nИди",
                  bpm: 90,
                  keyScale: "A minor",
                  timeSignature: "4",
                  styleTags: ["ballad"],
                  structure: "verse-chorus",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await lyricsPOST(lyricsRequest({ prompt: "rain", language: "ru" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      source: string;
      lyrics: string;
      plan: { bpm: number };
    };
    expect(body.source).toBe("grok");
    expect(body.lyrics).toContain("Дождь");
    expect(body.plan.bpm).toBe(90);
    const sent = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string) as {
      messages: Array<{ content: string }>;
    };
    expect(sent.messages.some((m) => m.content.includes("Russian"))).toBe(true);
    expect(String((fetchMock.mock.calls[0]![1] as RequestInit).headers)).not.toMatch(/secret/);
  });

  it("falls back to local lyrics when Grok refuses", async () => {
    process.env.XAI_API_KEY = "secret";
    setConnectionMode("grok");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "I can't write that." } }] }),
          { status: 200 },
        ),
      ),
    );
    const res = await lyricsPOST(lyricsRequest({ prompt: "a frank song", explicit: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; notice: string; lyrics: string };
    expect(body.source).toBe("local");
    expect(body.notice).toMatch(/declined/i);
    expect(body.lyrics).toContain("[verse]");
  });

  it("an untagged song from Grok is not called declined", async () => {
    process.env.XAI_API_KEY = "secret";
    setConnectionMode("grok");
    const content = JSON.stringify({ lyrics: "I can't help falling in love\nWith you tonight\nWith you tonight" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content } }] }))),
    );
    const res = await lyricsPOST(lyricsRequest({ prompt: "a love song" }));
    const body = (await res.json()) as { source: string; notice: string };
    expect(body.source).toBe("local");
    expect(body.notice).toBe(
      "Grok answered, but not with lyrics Wavesmith can use. Using the local writer instead.",
    );
  });

  it("does not call Grok in unrestricted mode", async () => {
    process.env.XAI_API_KEY = "secret";
    setConnectionMode("grok");
    setLyricsPolicy("unrestricted");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await lyricsPOST(lyricsRequest({ prompt: "local words" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; notice: string };
    expect(body.source).toBe("local");
    expect(body.notice).toMatch(/Unrestricted/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back when hybrid is on and the key is missing", async () => {
    setConnectionMode("grok");
    const res = await lyricsPOST(lyricsRequest({ prompt: "no key" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; notice: string };
    expect(body.source).toBe("local");
    expect(body.notice).toMatch(/no API key/i);
  });
});
