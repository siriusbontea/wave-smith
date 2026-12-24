/**
 * Hosted music engines: the request each one is sent, and how refusals and
 * errors are worded. Built from the providers' published API documentation
 * (docs/PROVIDERS.md); nothing here contacts either service.
 */
import { describe, expect, it } from "vitest";
import { elevenLabsBody, elevenLabsProblem, lyricsToChunks, stylesFromPrompt } from "@/lib/engine/elevenlabs";
import { lyriaInput, lyriaProblem, readLyriaAnswer } from "@/lib/engine/lyria";
import type { GenerateRequest } from "@/lib/engine/types";

// The queue sends lyrics "" for "write them for me" and "[inst]" for an instrumental.
const base: GenerateRequest = {
  prompt: "dreamy synth-pop, night drive, female vocals",
  lyrics: "",
  batchSize: 1,
  seeds: [1],
};

describe("ElevenLabs request", () => {
  it("sends a plain prompt when there are no lyrics", () => {
    expect(elevenLabsBody({ ...base, durationS: 60 }, "music_v2_5")).toEqual({
      model_id: "music_v2_5",
      prompt: base.prompt,
      force_instrumental: false,
      music_length_ms: 60_000,
    });
  });

  it("asks for an instrumental when the switch is on", () => {
    expect(elevenLabsBody({ ...base, lyrics: "[inst]" }, "music_v2")).toMatchObject({
      force_instrumental: true,
    });
  });

  it("keeps the song length inside the documented 3 s – 10 min range", () => {
    expect(elevenLabsBody({ ...base, durationS: 1 }, "m").music_length_ms).toBe(3_000);
    expect(elevenLabsBody({ ...base, durationS: 9999 }, "m").music_length_ms).toBe(600_000);
  });

  it("turns the person's lyrics into sections, sung as written", () => {
    const body = elevenLabsBody(
      { ...base, lyrics: "[Verse]\nCity lights are calling\nEngines hum below\n\n[Chorus]\nDrive all night" },
      "music_v2_5",
    );
    expect(body.prompt).toBeUndefined();
    const { chunks } = body.composition_plan as { chunks: Array<{ text: string; positive_styles: string[] }> };
    expect(chunks.map((c) => c.text)).toEqual([
      "[Verse]\nCity lights are calling\nEngines hum below",
      "[Chorus]\nDrive all night",
    ]);
    expect(chunks[0]!.positive_styles).toEqual(["dreamy synth-pop", "night drive", "female vocals"]);
  });
});

describe("lyricsToChunks", () => {
  it("shares a requested length between sections by their size", () => {
    const chunks = lyricsToChunks("[Verse]\na\nb\nc\n[Chorus]\nd", "pop", 40);
    expect(chunks.map((c) => c.duration_ms)).toEqual([30_000, 10_000]);
  });

  it("never asks for a section outside the documented 3 s – 2 min range", () => {
    const short = lyricsToChunks("[Verse]\na\n[Chorus]\nb", "pop", 2);
    expect(short.every((c) => c.duration_ms >= 3_000)).toBe(true);
    const long = lyricsToChunks("[Verse]\na", "pop", 600);
    expect(long[0]!.duration_ms).toBe(120_000);
  });

  it("continues a very long section in a second chunk (30-line limit)", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const chunks = lyricsToChunks(`[Verse]\n${lines}`, "pop", undefined);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]!.text.split("\n")).toHaveLength(30);
  });

  it("returns nothing for blank lyrics", () => {
    expect(lyricsToChunks("  \n \n", "pop", 30)).toEqual([]);
  });
});

describe("stylesFromPrompt", () => {
  it("falls back to the whole description when there are no commas", () => {
    expect(stylesFromPrompt("a slow sad song")).toEqual(["a slow sad song"]);
  });
});

describe("ElevenLabs problems", () => {
  it("passes on the wording ElevenLabs suggests after a refusal", () => {
    const msg = elevenLabsProblem(400, {
      detail: { status: "bad_prompt", data: { prompt_suggestion: "an upbeat pop song" } },
    });
    expect(msg).toContain("content rules");
    expect(msg).toContain("an upbeat pop song");
  });
  it("explains key, credit and rate problems", () => {
    expect(elevenLabsProblem(401, {})).toMatch(/API key/);
    expect(elevenLabsProblem(402, {})).toMatch(/no credits/);
    expect(elevenLabsProblem(429, {})).toMatch(/rate limit/);
  });
  it("includes the service's message for anything else", () => {
    expect(elevenLabsProblem(500, { detail: { message: "internal trouble" } })).toBe(
      "ElevenLabs returned an error (500): internal trouble",
    );
  });
});

describe("Lyria request", () => {
  it("asks for the length in words, since there is no length setting", () => {
    expect(lyriaInput({ ...base, durationS: 120 })).toMatch(/^Create a 2-minute song\. dreamy synth-pop/);
  });
  it("includes the person's lyrics, or asks for no vocals", () => {
    expect(lyriaInput({ ...base, lyrics: "[verse]\nHello" })).toContain("Lyrics:\n[Verse]\nHello");
    const instrumental = lyriaInput({ ...base, lyrics: "[inst]" });
    expect(instrumental).toContain("Instrumental only");
    expect(instrumental).not.toContain("Lyrics:");
  });
});

describe("Lyria answers", () => {
  it("finds the audio and any text in an answer", () => {
    const answer = readLyriaAnswer({
      steps: [
        { type: "thought", content: [{ type: "text", text: "ignored" }] },
        {
          type: "model_output",
          content: [
            { type: "text", text: "[Verse]\nWords" },
            { type: "audio", data: "QUJD", mime_type: "audio/wav" },
          ],
        },
      ],
    });
    expect(answer).toEqual({ audioBase64: "QUJD", mime: "audio/wav", text: "[Verse]\nWords" });
  });
  it("copes with an answer that has no audio", () => {
    expect(readLyriaAnswer({ steps: [] })).toEqual({ audioBase64: null, mime: null, text: null });
    expect(readLyriaAnswer(null)).toEqual({ audioBase64: null, mime: null, text: null });
  });
  it("says why a song was blocked", () => {
    expect(lyriaProblem(400, { error: { code: "recitation" } })).toMatch(/too close to existing lyrics/);
    expect(lyriaProblem(403, {})).toMatch(/paid tier/);
    expect(lyriaProblem(500, { error: { message: "boom" } })).toBe("Google Lyria returned an error (500): boom");
  });
});
