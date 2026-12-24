/**
 * Text-writer tests: the Grok CLI safety flags and output parsing, the
 * OpenAI-compatible client (stubbed fetch — no network), and which writer the
 * saved settings select. None of these spend a request anywhere.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultAppSettings } from "@/lib/settings/app";
import { apiWriterConfig, buildWriter, WriterError } from "@/lib/writer";
import { forgetGrokSession, grokArgs, grokEnv, parseGrokModels, parseGrokResult } from "@/lib/writer/grok-cli";
import { hasOllamaModel } from "@/lib/writer/ollama";
import { OpenAiCompatWriter } from "@/lib/writer/openai-compat";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Grok CLI arguments", () => {
  const args = grokArgs({ system: "You write lyrics.", user: "a song about rain" }, "");

  it("is a single turn with no web search, memory, sub-agents or planning", () => {
    expect(args.slice(0, 2)).toEqual(["--single", "a song about rain"]);
    expect(args[args.indexOf("--max-turns") + 1]).toBe("1");
    for (const flag of ["--disable-web-search", "--no-memory", "--no-subagents", "--no-plan"]) {
      expect(args).toContain(flag);
    }
  });

  it("restricts tools to one harmless read-only tool and never auto-approves", () => {
    expect(args[args.indexOf("--tools") + 1]).toBe("list_dir");
    expect(args).not.toContain("--always-approve");
  });

  it("replaces the CLI's coding prompt with the songwriting one", () => {
    expect(args[args.indexOf("--system-prompt-override") + 1]).toBe("You write lyrics.");
  });

  it("passes a model only when one was chosen", () => {
    expect(args).not.toContain("--model");
    const withModel = grokArgs({ system: "s", user: "u" }, "grok-4.6");
    expect(withModel[withModel.indexOf("--model") + 1]).toBe("grok-4.6");
  });
});

describe("Grok CLI environment", () => {
  it("uses a private settings folder inside the data folder, and only points at the login file", () => {
    vi.stubEnv("GROK_AUTH_PATH", "");
    const e = grokEnv();
    expect(e.GROK_HOME).toBe(path.join(process.env.DATA_DIR!, "grok-cli"));
    expect(fs.existsSync(e.GROK_HOME!)).toBe(true);
    expect(e.GROK_AUTH_PATH).toMatch(/auth\.json$/);
    // Wavesmith never copies the login into its own folder.
    expect(fs.readdirSync(e.GROK_HOME!)).toEqual([]);
  });

  it("switches off every import from other tools' settings", () => {
    const e = grokEnv();
    for (const tool of ["CLAUDE", "CURSOR", "CODEX"]) {
      for (const part of ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"]) {
        expect(e[`GROK_${tool}_${part}_ENABLED`]).toBe("0");
      }
    }
  });
});

describe("forgetGrokSession", () => {
  it("removes the finished run's transcript and the search index that copies it, and leaves other runs", () => {
    const home = fs.mkdtempSync(path.join(process.env.DATA_DIR!, "grok-home-"));
    const sessions = path.join(home, "sessions");
    const mine = path.join(sessions, "%2Fprivate%2Ftmp%2Fwavesmith-grok-AbC123");
    const other = path.join(sessions, "%2Fprivate%2Ftmp%2Fwavesmith-grok-ZzZ999");
    fs.mkdirSync(mine, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(mine, "chat_history.jsonl"), "lyrics");
    fs.writeFileSync(path.join(sessions, "session_search.sqlite"), "a second copy of the lyrics");
    fs.writeFileSync(path.join(sessions, "session_search.sqlite-wal"), "");

    forgetGrokSession(home, "/private/tmp/wavesmith-grok-AbC123");

    expect(fs.existsSync(mine)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.existsSync(path.join(sessions, "session_search.sqlite"))).toBe(false);
    expect(fs.existsSync(path.join(sessions, "session_search.sqlite-wal"))).toBe(false);
  });

  it("does nothing when no transcripts were kept", () => {
    expect(() => forgetGrokSession(path.join(process.env.DATA_DIR!, "nowhere"), "/tmp/x")).not.toThrow();
  });
});

describe("parseGrokResult", () => {
  it("reads the text of a successful answer", () => {
    expect(parseGrokResult(JSON.stringify({ text: "[Verse]\nLine", is_error: false }))).toBe("[Verse]\nLine");
  });
  it("falls back to the result field", () => {
    expect(parseGrokResult(JSON.stringify({ result: "Title One" }))).toBe("Title One");
  });
  it("turns a reported error into a plain message", () => {
    expect(() => parseGrokResult(JSON.stringify({ text: "usage limit reached", is_error: true }))).toThrow(
      /Grok reported a problem: usage limit reached/,
    );
  });
  it("rejects empty answers and non-JSON output", () => {
    expect(() => parseGrokResult(JSON.stringify({ text: "  " }))).toThrow(WriterError);
    expect(() => parseGrokResult("Error: not authenticated")).toThrow(WriterError);
  });
});

describe("parseGrokModels", () => {
  // Shape of `grok models` output, Grok CLI 1.0.116.
  const SIGNED_IN = [
    "You are logged in with grok.com.",
    "",
    "Default model: grok-4.7",
    "",
    "Available models:",
    "  * grok-4.7 (default)",
    "  - grok-4.7-build-fast",
    "  - grok-4.6",
  ].join("\n");

  it("reads the sign-in state, the models and the default", () => {
    expect(parseGrokModels(SIGNED_IN)).toEqual({
      signedIn: true,
      models: ["grok-4.7", "grok-4.7-build-fast", "grok-4.6"],
      defaultModel: "grok-4.7",
    });
  });

  it("reports signed out when the CLI says so", () => {
    expect(parseGrokModels("Not authenticated. Run `grok login`.").signedIn).toBe(false);
    expect(parseGrokModels("You are not logged in.").signedIn).toBe(false);
  });
});

describe("hasOllamaModel", () => {
  const models = [{ name: "dolphin3:8b", sizeBytes: 1 }, { name: "bge-m3:latest", sizeBytes: 1 }];
  it("matches an exact tag and an implied :latest", () => {
    expect(hasOllamaModel(models, "dolphin3:8b")).toBe(true);
    expect(hasOllamaModel(models, "bge-m3")).toBe(true);
  });
  it("does not match a different size of the same family", () => {
    expect(hasOllamaModel(models, "dolphin3:70b")).toBe(false);
  });
});

describe("OpenAiCompatWriter", () => {
  const cfg = {
    label: "TestCo",
    baseUrl: "https://api.example.test/v1/",
    model: "model-x",
    apiKey: "sk-test-0000",
    keyRequired: true,
  };

  it("needs an address, a key and a model before it is available — without calling out", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect((await new OpenAiCompatWriter({ ...cfg, baseUrl: "" }).status()).available).toBe(false);
    expect((await new OpenAiCompatWriter({ ...cfg, apiKey: null }).status()).reason).toMatch(/API key/);
    expect((await new OpenAiCompatWriter({ ...cfg, model: "" }).status()).reason).toMatch(/model/);
    expect((await new OpenAiCompatWriter(cfg).status()).available).toBe(true);
    // A server on this computer needs no key.
    expect((await new OpenAiCompatWriter({ ...cfg, apiKey: null, keyRequired: false }).status()).available).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends only the model and the two messages (no sampling settings)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "hello" } }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const text = await new OpenAiCompatWriter(cfg).complete({ system: "sys", user: "usr" });
    expect(text).toBe("hello");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test-0000");
    expect(JSON.parse(init.body as string)).toEqual({
      model: "model-x",
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "usr" },
      ],
    });
  });

  it.each([
    [401, /did not accept the API key/],
    [402, /no credit left/],
    [404, /check the model name/],
    [429, /limit was reached/],
  ])("explains HTTP %i in plain words", async (status, pattern) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "nope" } }), { status })),
    );
    await expect(new OpenAiCompatWriter(cfg).complete({ system: "s", user: "u" })).rejects.toThrow(pattern);
  });

  it("passes the service's own words along for other errors, without the key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "Content violates usage guidelines" } }), { status: 400 }),
      ),
    );
    const err = await new OpenAiCompatWriter(cfg).complete({ system: "s", user: "u" }).catch((e: Error) => e);
    expect((err as Error).message).toContain("Content violates usage guidelines");
    expect((err as Error).message).not.toContain("sk-test-0000");
  });

  it("reports an unreachable service plainly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(new OpenAiCompatWriter(cfg).complete({ system: "s", user: "u" })).rejects.toThrow(
      /Could not reach TestCo/,
    );
  });
});

describe("buildWriter", () => {
  it("is local by default", () => {
    expect(buildWriter(defaultAppSettings()).provider).toBe("local");
  });

  it.each(["grok-cli", "api", "off", "local"] as const)("selects the %s writer", (lyricsProvider) => {
    expect(buildWriter({ ...defaultAppSettings(), lyricsProvider }).provider).toBe(lyricsProvider);
  });

  it("an off writer is unavailable and says why", async () => {
    const status = await buildWriter({ ...defaultAppSettings(), lyricsProvider: "off" }).status();
    expect(status.available).toBe(false);
    expect(status.reason).toBeTruthy();
  });

  it("uses the preset's address, and the person's address for a custom server", () => {
    const xai = apiWriterConfig({ ...defaultAppSettings(), lyricsApiPreset: "xai" });
    expect(xai.baseUrl).toBe("https://api.grok.com/v1");
    expect(xai.keyRequired).toBe(true);
    const custom = apiWriterConfig({
      ...defaultAppSettings(),
      lyricsApiPreset: "custom",
      lyricsApiBaseUrl: "http://127.0.0.1:1234/v1",
    });
    expect(custom.baseUrl).toBe("http://127.0.0.1:1234/v1");
    expect(custom.keyRequired).toBe(false);
  });
});
