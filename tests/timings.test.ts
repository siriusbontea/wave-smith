import { describe, expect, it } from "vitest";
import heard from "./fixtures/aligner-answers.json";
import { sectionsForTimeline } from "@/lib/songs/sections";
import { keepHeardLines, lyricTokens, mockTimings, parseAlignerPayload, parseStoredTimings, timingsToLrc } from "@/lib/lyrics/timings";

describe("lyric timings", () => {
  it("round-trips stored mock timings, including word startS", () => {
    const lyrics = "[verse]\nCity lights\n[chorus]\nHold the line";
    const stored = JSON.stringify(mockTimings(lyrics, 10));
    const parsed = parseStoredTimings(stored);
    expect(parsed?.source).toBe("mock");
    expect(parsed?.lines.map((line) => line.text)).toEqual(["City lights", "Hold the line"]);
    expect(parsed?.lines[1]?.words.map((word) => word.text)).toEqual(["Hold", "the", "line"]);
    expect(parsed?.lines[0]?.startS).toBe(0);
    expect(timingsToLrc(parsed!)).toMatch(/\[00:00\.00\]City lights/);
  });

  it("accepts aligner stdout that uses start and end", () => {
    const parsed = parseAlignerPayload(
      {
        lines: [
          {
            text: "Hold the line",
            words: [
              { text: "Hold", start: 1.2, end: 1.5 },
              { text: "the", start: 1.5, end: 1.7 },
              { text: "line", start: 1.7, end: 2.1 },
            ],
          },
        ],
      },
      10,
    );
    expect(parsed?.source).toBe("aligned");
    expect(parsed?.lines[0]?.words[0]).toEqual({ text: "Hold", startS: 1.2, endS: 1.5 });
  });

  type Answer = typeof heard.song;
  const counts = (answer: Answer, seconds: number) => {
    const lines = parseAlignerPayload(answer, seconds)?.lines ?? [];
    return [lines.filter((line) => !line.estimated).length, lines.length];
  };

  // Real answers for two full songs, 2026-12-24. The fixtures' counts are in lib/lyrics/timings.ts.
  it.each([
    ["a full song", heard.fullSong, 22],
    ["the voice of that song alone", heard.fullSongVoice, 20],
    ["another full song", heard.otherFullSong, 18],
  ])("keeps the lines that were heard, and estimates the others between their neighbours: %s", (_what, answer, expected) => {
    expect(counts(answer, 174)).toEqual([expected, 28]);
    const lines = parseAlignerPayload(answer, 174)!.lines;
    lines.forEach((line, i) => {
      expect(line.text).toBe(answer.lines[i]!.text);
      const raw = answer.lines[i]!.words;
      if (!line.estimated) {
        // As the aligner said, to a tenth of a second.
        expect(line.startS).toBeCloseTo(raw[0]!.start, 0.9);
        expect(line.endS).toBeCloseTo(raw.at(-1)!.end, 0.9);
      }
      expect(line.endS).toBeGreaterThanOrEqual(line.startS);
      expect(line.words[0]!.startS).toBe(line.startS);
      expect(line.words.at(-1)!.endS).toBe(line.endS);
      if (i > 0) expect(line.startS).toBeGreaterThanOrEqual(lines[i - 1]!.endS - 0.1);
    });
  });

  it("keeps the lines that were heard where a separate transcription has them", () => {
    const lines = parseAlignerPayload(heard.fullSong, 174)!.lines;
    // Starts from evidence/M9/what-whisper-hears.txt, which was made without the lyrics.
    for (const [start, seconds] of [["As we approach", 84], ["But in our hearts", 153], ["A dreamy night drive", 162]] as const) {
      const line = lines.find((l) => l.text.startsWith(start))!;
      expect(line.estimated).toBeUndefined();
      expect(Math.abs(line.startS - seconds)).toBeLessThan(1);
    }
    // Four lines in a row were not heard: they share the time between line 8 and line 13.
    expect(lines.slice(8, 12).map((line) => line.estimated)).toEqual([true, true, true, true]);
    expect(lines[8]!.startS).toBe(lines[7]!.endS);
    expect(lines[11]!.endS).toBe(lines[12]!.startS);
  });

  it("keeps the lines that were heard when the first or last line was not, at the pace of the others", () => {
    const line = (text: string, startS: number, endS: number) => ({ text, startS, endS, words: [{ text, startS, endS }] });
    const lines = keepHeardLines([line("aaaa", 9, 9), line("bbbb", 10, 12), line("cccc", 12, 14), line("dddd", 14, 14)], 15)!;
    expect(lines.map((l) => [l.startS, l.endS, l.estimated ?? false])).toEqual([[8, 10, true], [10, 12, false], [12, 14, false], [14, 15, true]]);
  });

  it("few lines were heard: the whole answer is refused, also when it was stored earlier", () => {
    const line = (text: string, startS: number, endS: number) => ({ text, startS, endS, words: [{ text, startS, endS }] });
    expect(keepHeardLines([line("a", 0, 1), line("b", 1, 2), line("c", 2, 2), line("d", 2, 2)], 10)).toHaveLength(4);
    expect(keepHeardLines([line("a", 0, 1), line("b", 1, 1), line("c", 1, 1)], 10)).toBeNull();
    expect(keepHeardLines([], 10)).toBeNull();
    for (const answer of [heard.song, heard.instrumental]) {
      expect(parseAlignerPayload(answer, 30)).toBeNull();
      expect(parseStoredTimings(JSON.stringify({ source: "aligned", lines: answer.lines }), 30)).toBeNull();
    }
  });

  it("stored times: keeps the lines that were heard, marks the others, and reading again changes nothing", () => {
    // As an earlier version stored them: no mark.
    const old = heard.fullSong.lines.map((line) => ({
      text: line.text,
      startS: line.words[0]!.start,
      endS: line.words.at(-1)!.end,
      words: line.words.map((w) => ({ text: w.text, startS: w.start, endS: w.end })),
    }));
    const once = parseStoredTimings(JSON.stringify({ source: "aligned", lines: old }), 174)!;
    expect(once.lines).toEqual(parseAlignerPayload(heard.fullSong, 174)!.lines);
    expect(parseStoredTimings(JSON.stringify(once), 174)).toEqual(once);
  });

  // Real answers of the aligner, 2026-12-24: a song that sings two or three of its six lines, and a piano piece.
  it.each([
    ["a song that does not sing every line", heard.song, 30],
    ["a piece without a voice", heard.instrumental, 10],
  ])("refuses lines with no length: %s", (_what, answer, seconds) => {
    expect(parseAlignerPayload(answer, seconds)).toBeNull();
  });

  it("refuses a line of which half the words were not placed, although it has a length", () => {
    const line = (placed: number) => ({
      lines: [{ text: "x", words: Array.from({ length: 6 }, (_, i) => ({ text: "la", start: Math.min(i, placed), end: Math.min(i + 1, placed) })) }],
    });
    expect(parseAlignerPayload(line(3), 10)).toBeNull();
    expect(parseAlignerPayload(line(4), 10)?.lines).toHaveLength(1);
  });

  it("stored times with lines of no length are not used: the estimate comes back", () => {
    const stored = JSON.stringify({
      source: "aligned",
      lines: heard.song.lines.map((line) => ({
        text: line.text,
        startS: line.words[0]!.start,
        endS: line.words.at(-1)!.end,
        words: line.words.map((w) => ({ text: w.text, startS: w.start, endS: w.end })),
      })),
    });
    const timings = parseStoredTimings(stored);
    expect(timings).toBeNull();
    const lyrics = `[verse]\n${heard.song.lines.map((line) => line.text).join("\n")}`;
    expect(sectionsForTimeline(lyrics, 30, timings).source).toBe("estimated");
  });

  it("splits a Japanese line into more than one token", () => {
    const tokens = lyricTokens("さくらがさいた");
    expect(tokens.length).toBeGreaterThan(1);
  });
});
