/**
 * lib/lyrics/timings.ts — word and line times stored on a song.
 *
 * The engine REST API does not return LRC (ENGINE_NOTES §7). A local aligner
 * writes this JSON; the editor falls back to tag estimates when it is missing
 * or no longer matches the lyric text.
 */

export interface WordTiming {
  text: string;
  startS: number;
  endS: number;
}

export interface LineTiming {
  text: string;
  startS: number;
  endS: number;
  words: WordTiming[];
  /** The aligner did not hear this line. Its times are a guess between its neighbours. */
  estimated?: true;
}

export interface LyricTimings {
  /** "aligned" is the local Whisper aligner. "mock" is demo mode only. */
  source: "aligned" | "mock";
  lines: LineTiming[];
  /** The lyrics that were timed, tags included. Missing on times stored by an earlier version. */
  lyrics?: string;
}

const TAG_LINE =
  /^\s*(?:\[([^\]]+)\]|((?:verse|chorus|bridge|intro|outro|pre-chorus|prechorus|hook|break)(?:\s*\d+)?)\s*:)\s*$/i;

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Sung lines only. Structure tags are not timed. */
export function singableLines(lyrics: string): string[] {
  return lyrics
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !TAG_LINE.test(line));
}

/** A line as it is compared: letters, numbers and single spaces. */
export function normalizeLine(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Are these the lyrics that were timed? Only when their lines are the timed lines, one by one.
 * As many lines is no proof: words can be rewritten, and lines moved from one section to another.
 */
export function areTimedLyrics(lyrics: string, timed: LineTiming[]): boolean {
  const lines = singableLines(lyrics);
  return lines.length === timed.length && lines.every((line, i) => normalizeLine(line) === normalizeLine(timed[i]!.text));
}

function clampSpan(start: number, end: number, durationS: number): { startS: number; endS: number } {
  const duration = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
  const startS = Math.max(0, Math.min(duration, start));
  const endS = Math.max(startS, Math.min(duration || end, end));
  return { startS: roundTenth(startS), endS: roundTenth(Math.max(endS, startS)) };
}

const CJK = /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

/** Split a sung line into words. CJK lines use a word segmenter; a line with no break stays one token. */
export function lyricTokens(line: string): string[] {
  const spaced = line.split(/\s+/).filter(Boolean);
  if (spaced.length > 1 || !CJK.test(line)) return spaced;
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return spaced;
  const locale = /[\u3040-\u30FF]/.test(line) ? "ja" : /[\uAC00-\uD7AF]/.test(line) ? "ko" : "zh";
  const words = [...new Intl.Segmenter(locale, { granularity: "word" }).segment(line)]
    .filter((part) => part.isWordLike)
    .map((part) => part.segment);
  return words.length > 1 ? words : spaced;
}

/** Even character-weighted times. Demo mode and tests use this; it is not alignment. */
export function mockTimings(lyrics: string, durationS: number): LyricTimings {
  const lines = singableLines(lyrics);
  const duration = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
  if (lines.length === 0 || duration <= 0) return { source: "mock", lines: [] };
  const weights = lines.map((line) => Math.max(1, line.length));
  const total = weights.reduce((sum, n) => sum + n, 0);
  let cursor = 0;
  const timed = lines.map((line, index) => {
    const span = (duration * weights[index]!) / total;
    const start = cursor;
    const end = index === lines.length - 1 ? duration : cursor + span;
    cursor = end;
    const words = lyricTokens(line);
    const wordSpan = (end - start) / Math.max(1, words.length);
    return {
      text: line,
      startS: roundTenth(start),
      endS: roundTenth(end),
      words: words.map((text, i) => ({
        text,
        startS: roundTenth(start + i * wordSpan),
        endS: roundTenth(i === words.length - 1 ? end : start + (i + 1) * wordSpan),
      })),
    };
  });
  return { source: "mock", lines: timed };
}

interface AlignerWord {
  text?: unknown;
  start?: unknown;
  end?: unknown;
}

interface AlignerLine {
  text?: unknown;
  words?: unknown;
}

/**
 * Which lines did the aligner hear? It always answers. For words it did not find it
 * gives times of no length, piled up at one moment. So a line counts as heard when it
 * has a length and more than half of its words have one.
 */
function wasHeard(line: LineTiming): boolean {
  const placed = line.words.filter((word) => word.endS > word.startS).length;
  // Stored lines can come without words. Then only the length can be judged.
  return !line.estimated && line.endS > line.startS && (line.words.length === 0 || placed * 2 > line.words.length);
}

/**
 * Below this share of heard lines the whole answer is refused. Real answers, counted
 * on 2026-12-24 with wasHeard() (tests/fixtures/aligner-answers.json):
 *
 *   22 of 28   a full song, whole mix. Kept: several starts are within 3 s of a
 *              separate transcription of the same song
 *   20 of 28   the voice track of that song. Kept, for the same reason
 *   18 of 28   another full song, whole mix. Kept: most of its heard lines start within
 *              3 s of its transcription, and the lines that piled up are left out
 *    1 of 6    a 30-second song that does not sing all its lines. Refused
 *    0 of 6    a piano piece without a voice. Refused
 *
 * Nothing between 1 of 6 and 18 of 28 was seen, so half is our choice.
 */
const HEARD_LIMIT = 1 / 2;

/** Words spread evenly over a span, for a line that was not heard. */
function guessLine(line: LineTiming, startS: number, endS: number): LineTiming {
  const each = (endS - startS) / Math.max(1, line.words.length);
  return {
    text: line.text,
    startS: roundTenth(startS),
    endS: roundTenth(endS),
    words: line.words.map((word, i) => ({
      text: word.text,
      startS: roundTenth(startS + i * each),
      endS: roundTenth(startS + (i + 1) * each),
    })),
    estimated: true,
  };
}

/**
 * Keep the lines that were heard, as they are. Lines between two of them share the
 * time between those two by their length in letters. Before the first and after the
 * last heard line there is only one neighbour, so they get the pace of the heard
 * lines. Null when few lines were heard. A second run changes nothing.
 */
export function keepHeardLines(lines: LineTiming[], durationS: number | null): LineTiming[] | null {
  const heard = lines.filter(wasHeard);
  if (heard.length === 0 || heard.length < lines.length * HEARD_LIMIT) return null;
  const letters = (some: LineTiming[]) => some.reduce((sum, line) => sum + Math.max(1, line.text.length), 0);
  const pace = heard.reduce((sum, line) => sum + line.endS - line.startS, 0) / letters(heard);
  const out: LineTiming[] = [];
  for (let i = 0; i < lines.length; ) {
    if (wasHeard(lines[i]!)) {
      out.push(lines[i]!);
      i += 1;
      continue;
    }
    let next = i;
    while (next < lines.length && !wasHeard(lines[next]!)) next += 1;
    const run = lines.slice(i, next);
    const need = letters(run) * pace;
    const before = lines[i - 1]?.endS;
    const after = lines[next]?.startS;
    const from = before ?? Math.max(0, (after ?? 0) - need);
    const to = Math.max(from, after ?? Math.min(durationS && durationS > 0 ? durationS : Infinity, from + need));
    let cursor = from;
    for (const line of run) {
      const end = cursor + ((to - from) * Math.max(1, line.text.length)) / letters(run);
      out.push(guessLine(line, cursor, end));
      cursor = end;
    }
    i = next;
  }
  return out;
}

/** Validate the aligner's stdout. Returns null when the payload is unusable, also when few lines were heard. */
export function parseAlignerPayload(raw: unknown, durationS: number): LyricTimings | null {
  if (!raw || typeof raw !== "object") return null;
  const linesRaw = (raw as { lines?: unknown }).lines;
  if (!Array.isArray(linesRaw)) return null;
  const lines: LineTiming[] = [];
  for (const entry of linesRaw) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as AlignerLine;
    const wordsRaw = Array.isArray(row.words) ? row.words : [];
    const words: WordTiming[] = [];
    for (const word of wordsRaw) {
      if (!word || typeof word !== "object") continue;
      const w = word as AlignerWord;
      const text = typeof w.text === "string" ? w.text.trim() : "";
      const start = typeof w.start === "number" ? w.start : Number(w.start);
      const end = typeof w.end === "number" ? w.end : Number(w.end);
      if (!text || !Number.isFinite(start) || !Number.isFinite(end)) continue;
      const span = clampSpan(start, end, durationS);
      words.push({ text, startS: span.startS, endS: span.endS });
    }
    if (words.length === 0) continue;
    const text =
      typeof row.text === "string" && row.text.trim()
        ? row.text.trim()
        : words.map((w) => w.text).join(" ");
    lines.push({
      text,
      startS: words[0]!.startS,
      endS: words[words.length - 1]!.endS,
      words,
    });
  }
  const kept = keepHeardLines(lines, durationS);
  return kept && { source: "aligned", lines: kept };
}

function readSeconds(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Read timings written by the aligner job. Accepts start/end (aligner stdout) and startS/endS (stored). */
export function parseStoredTimings(raw: string | null | undefined, durationS: number | null = null): LyricTimings | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const source = (parsed as { source?: unknown }).source;
    if (source !== "aligned" && source !== "mock") return null;
    const { lines: linesRaw, lyrics } = parsed as { lines?: unknown; lyrics?: unknown };
    if (!Array.isArray(linesRaw)) return null;
    const lines: LineTiming[] = [];
    for (const entry of linesRaw) {
      if (!entry || typeof entry !== "object") continue;
      const row = entry as {
        text?: unknown;
        startS?: unknown;
        endS?: unknown;
        words?: unknown;
        estimated?: unknown;
      };
      const wordsRaw = Array.isArray(row.words) ? row.words : [];
      const words: WordTiming[] = [];
      for (const word of wordsRaw) {
        if (!word || typeof word !== "object") continue;
        const w = word as { text?: unknown; start?: unknown; end?: unknown; startS?: unknown; endS?: unknown };
        const text = typeof w.text === "string" ? w.text.trim() : "";
        const start = readSeconds(w.startS ?? w.start);
        const end = readSeconds(w.endS ?? w.end);
        if (!text || start == null || end == null) continue;
        words.push({ text, startS: roundTenth(start), endS: roundTenth(Math.max(start, end)) });
      }
      const text =
        typeof row.text === "string" && row.text.trim()
          ? row.text.trim()
          : words.map((w) => w.text).join(" ");
      if (!text) continue;
      const startS = readSeconds(row.startS) ?? words[0]?.startS ?? null;
      const endS = readSeconds(row.endS) ?? words[words.length - 1]?.endS ?? null;
      if (startS == null || endS == null) continue;
      lines.push({
        text,
        startS: roundTenth(startS),
        endS: roundTenth(Math.max(startS, endS)),
        words,
        ...(row.estimated === true ? { estimated: true as const } : {}),
      });
    }
    if (lines.length === 0) return null;
    // An earlier version kept times that were not heard, without a mark. The same rule sorts them out here.
    const kept = source === "aligned" ? keepHeardLines(lines, durationS) : lines;
    return kept && { source, lines: kept, ...(typeof lyrics === "string" ? { lyrics } : {}) };
  } catch {
    return null;
  }
}

/**
 * Before new lyrics are saved: keeps the old ones with the times, because the times
 * belong to them. Null when there is nothing to keep, or they are not proven to be the ones that were timed.
 */
export function withTimedLyrics(raw: string | null, lyrics: string | null): string | null {
  const timings = parseStoredTimings(raw);
  if (!raw || !lyrics || !timings || timings.lyrics !== undefined) return null;
  if (!areTimedLyrics(lyrics, timings.lines)) return null;
  return JSON.stringify({ ...(JSON.parse(raw) as object), lyrics });
}

/** Standard LRC, one timestamp per sung line. */
export function timingsToLrc(timings: LyricTimings): string {
  return timings.lines
    .map((line) => `[${formatLrcStamp(line.startS)}]${line.text}`)
    .join("\n");
}

function formatLrcStamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const remain = safe - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${remain.toFixed(2).padStart(5, "0")}`;
}
