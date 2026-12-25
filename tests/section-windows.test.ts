/**
 * A section keeps the place where it is sung while its words are edited, and says
 * so when that place can't be known (lib/songs/sections.ts).
 */
import { describe, expect, it } from "vitest";
import { withTimedLyrics, type LineTiming, type LyricTimings } from "@/lib/lyrics/timings";
import { piecesAt, replaceSectionBody, sectionsForTimeline, tidyLyrics } from "@/lib/songs/sections";

const LYRICS = [
  "[Verse 1]", "Rain on the glass", "Nobody home", "",
  "[Chorus]", "Hold the line", "Hold it tight", "",
  "[Verse 2]", "Trains in the dark", "Lights going by", "",
  "[Chorus]", "Hold the line", "Hold it tight", "",
  "[Outro]", "Good night",
].join("\n");
const STARTS = [20, 30, 60, 70, 82, 95, 120, 130, 150];
const TEXTS = LYRICS.split("\n").filter((line) => line && !line.startsWith("["));

function timed(estimated: number[] = [], lyrics: string | undefined = LYRICS): LyricTimings {
  const lines = TEXTS.map((text, i): LineTiming => ({
    text, startS: STARTS[i]!, endS: STARTS[i]! + 8, words: [], ...(estimated.includes(i) ? { estimated: true as const } : {}),
  }));
  return { source: "aligned", lines, ...(lyrics ? { lyrics } : {}) };
}
const VERSE_1 = [20, 38];
const CHORUS_1 = [60, 78];
const VERSE_2 = [82, 103];
const CHORUS_2 = [120, 138];
const OUTRO = [150, 158];
const ALL = [VERSE_1, CHORUS_1, VERSE_2, CHORUS_2, OUTRO];

const place = (lyrics: string, timings = timed(), saved?: string) =>
  sectionsForTimeline(lyrics, 180, timings, saved).sections.map((s) => (s.lines ? [s.startS, s.endS] : s.place));
const edit = (index: number, body: string) => replaceSectionBody(LYRICS, index, body);

describe("a section keeps its own window", () => {
  it("with nothing changed", () => expect(place(LYRICS)).toEqual(ALL));

  it.each([
    ["other words", "New words here\nAnd here"],
    ["fewer lines", "One line"],
    ["more lines", "One\nTwo\nThree\nFour"],
    ["no words", ""],
    ["the words of the other verse", "Rain on the glass\nNobody home"],
  ])("with %s", (_what, body) => {
    for (const index of ALL.keys()) expect(place(edit(index, body)), `section ${index}`).toEqual(ALL);
  });

  it("with every section rewritten", () => {
    let lyrics = LYRICS;
    for (const index of ALL.keys()) lyrics = replaceSectionBody(lyrics, index, `New ${index}`);
    expect(place(lyrics)).toEqual(ALL);
  });

  it("with one tag renamed, also when its words are new", () => {
    expect(place(LYRICS.replace("[Verse 2]", "[Bridge]"))).toEqual(ALL);
    expect(place(edit(2, "All new").replace("[Verse 2]", "[Bridge]"))).toEqual(ALL);
  });

  it("with every tag renamed and the words kept", () => {
    expect(place(LYRICS.replaceAll(/\[(\w)/g, "[My $1"))).toEqual(ALL);
  });

  it("in a song timed by an older version, when the saved lyrics are the timed ones", () => {
    const old = { ...timed(), lyrics: undefined };
    expect(place(edit(1, "All new"), old, LYRICS)).toEqual(ALL);
  });

  it("after the edited lyrics were saved", () => {
    const next = edit(1, "All new\nAnd more\nAnd more");
    expect(place(next, timed(), next)).toEqual(ALL);
  });
});

describe("a song timed by an older version, rewritten and saved since", () => {
  const old = { ...timed(), lyrics: undefined };
  // As many lines as before, but split in another way: verse 2 lines to 1, chorus 2 lines to 3.
  const rewritten = LYRICS.replace("Rain on the glass\nNobody home\n\n[Chorus]\nHold the line\nHold it tight", "Only one\n\n[Chorus]\nHold the line\nHold it tight\nAnd hold on");

  it("does not take the saved lyrics for the timed ones by their number of lines", () => {
    expect(place(rewritten, old, rewritten)).toEqual(["not-found", "not-found", VERSE_2, CHORUS_2, OUTRO]);
    // The words that are still there keep their place while something else is typed.
    expect(place(replaceSectionBody(rewritten, 0, "Another"), old, rewritten)).toEqual(["not-found", "not-found", VERSE_2, CHORUS_2, OUTRO]);
    // With the words that were timed put back, all is known again.
    expect(place(LYRICS, old, rewritten)).toEqual(ALL);
  });

  it("does not store those lyrics with the times", () => {
    expect(withTimedLyrics(JSON.stringify(old), rewritten)).toBeNull();
    // Other capitals and punctuation are still the same words.
    const same = LYRICS.replace("Nobody home", "nobody home!");
    expect(JSON.parse(withTimedLyrics(JSON.stringify(old), same)!)).toMatchObject({ lyrics: same });
  });
});

describe("sections added, removed or moved", () => {
  it("a new section is not found, and the others keep their times", () => {
    const lyrics = LYRICS.replace("[Verse 2]", "[Bridge]\nBrand new\n\n[Verse 2]");
    expect(place(lyrics)).toEqual([VERSE_1, CHORUS_1, "not-found", VERSE_2, CHORUS_2, OUTRO]);
  });

  it("a new section without words is said to have none", () => {
    expect(place(LYRICS.replace("[Verse 2]", "[Break]\n\n[Verse 2]"))[2]).toBe("no-words");
  });

  it("a removed section leaves the others where they are", () => {
    const lyrics = LYRICS.replace("[Verse 2]\nTrains in the dark\nLights going by\n\n", "");
    expect(place(lyrics)).toEqual([VERSE_1, CHORUS_1, CHORUS_2, OUTRO]);
  });

  it("does not guess which of two equal choruses is left", () => {
    const lyrics = "[Verse 1]\nRain on the glass\nNobody home\n[Chorus]\nHold the line\nHold it tight\n[Outro]\nGood night";
    expect(place(lyrics)).toEqual([VERSE_1, "not-found", OUTRO]);
  });

  it("swapped sections do not take each other's times", () => {
    const lyrics = "[Verse 2]\nTrains in the dark\nLights going by\n[Verse 1]\nRain on the glass\nNobody home\n[Outro]\nGood night";
    expect(place(lyrics)).toEqual(["not-found", "not-found", OUTRO]);
  });

  it("other lyrics altogether get the estimate for every section", () => {
    const result = sectionsForTimeline("[A]\nx\n[B]\ny", 180, timed());
    expect(result.source).toBe("estimated");
    expect(result.sections.map((s) => s.place)).toEqual(["tags", "tags"]);
  });
});

it("a section with no heard line does not count as heard", () => {
  const { sections } = sectionsForTimeline(LYRICS, 180, timed([2, 3, 4]));
  expect(sections.map((s) => s.place)).toEqual(["heard", "unheard", "heard", "heard", "heard"]);
});

describe("rewriting one section's words", () => {
  it("changes nothing else and trims nothing", () => {
    const lyrics = "A line before the first tag\n\n[Verse 1]\n\n  One \n\nTwo\n\n\nChorus:\nHook\n";
    const { before, body, after } = piecesAt(lyrics, 0)!;
    expect(before + body + after).toBe(lyrics);
    expect(body).toBe("  One \n\nTwo");
    expect(replaceSectionBody(lyrics, 0, "New \n")).toBe("A line before the first tag\n\n[Verse 1]\n\nNew \n\n\n\nChorus:\nHook\n");
    expect(piecesAt("[a]\n[b]", 1)).toEqual({ before: "[a]\n[b]\n", body: "", after: "" });
    expect(replaceSectionBody("[a]\n[b]\nx", 0, "y")).toBe("[a]\ny\n[b]\nx");
    expect(replaceSectionBody("no tags ", 0, "still none ")).toBe("still none ");
  });

  it("tidies for saving", () => expect(tidyLyrics("\n[a]\r\nOne \n\n  Two\n\n")).toBe("[a]\nOne\n\n  Two"));
});

describe("the timed lyrics stay with the times", () => {
  const raw = JSON.stringify({ ...timed(), lyrics: undefined });
  it("are kept when new lyrics are saved over an older song", () => {
    expect(JSON.parse(withTimedLyrics(raw, LYRICS)!)).toMatchObject({ source: "aligned", lyrics: LYRICS });
  });
  it("are not replaced later, and not made up", () => {
    expect(withTimedLyrics(JSON.stringify(timed()), "other")).toBeNull();
    expect(withTimedLyrics(raw, "[a]\nOne line")).toBeNull();
    expect(withTimedLyrics(null, LYRICS)).toBeNull();
  });
});
