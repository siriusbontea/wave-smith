/**
 * lib/songs/sections.ts — lyric structure → a section timeline.
 *
 * ACE-Step's REST API does not return LRC (ENGINE_NOTES §7). When a local
 * alignment is stored, a section is cut where its lines were sung. Otherwise
 * boundaries are estimated: split on [verse]/[chorus]/… tags (or "Verse 1:"
 * labels) and share the song duration by line count. A song with no tags becomes
 * one "Middle" window so a regenerate still leaves the intro and ending untouched.
 *
 * The times belong to the words that were timed, and those are what the recording
 * has. So a section keeps its window while its words are rewritten. When sections
 * were added, removed or moved, it keeps it only if it can be told which part of
 * the recording it is; otherwise it says so and gets the estimate (sungAt).
 */
import { areTimedLyrics, normalizeLine, singableLines, type LineTiming, type LyricTimings } from "@/lib/lyrics/timings";

export interface LyricSection {
  index: number;
  /** Short name shown in the editor ("Chorus", "Middle"). */
  label: string;
  /** Tag line to keep when rewriting, e.g. "[chorus]". Empty for the synthetic middle. */
  tag: string;
  /** Lines inside the section, without the tag. */
  body: string;
  startS: number;
  endS: number;
  /** True when the song had no structure tags and we invented a middle window. */
  synthetic: boolean;
  /** What is sung in this window in the recording. Present when timings were applied. */
  lines?: LineTiming[];
}

/**
 * Where a section's window comes from:
 *   heard      its timed lines, at least one of them heard
 *   unheard    its timed lines, none of them heard: a guess between its neighbours
 *   no-words   the lyric tags, because nothing was sung here to be timed
 *   not-found  the lyric tags, because it can't be told where it is in the recording
 *   tags       the lyric tags, because the song has no usable times
 */
export type SectionPlace = "heard" | "unheard" | "no-words" | "not-found" | "tags";

export interface PlacedSection extends LyricSection {
  place: SectionPlace;
}

export type SectionTimingSource = "aligned" | "mock" | "estimated";

/** Bracket tags, or "Verse 1:" / "Chorus:" labels. A bare lyric line like "Hook" is not a tag. */
const TAG_LINE =
  /^\s*(?:\[([^\]]+)\]|((?:verse|chorus|bridge|intro|outro|pre-chorus|prechorus|hook|break)(?:\s*\d+)?)\s*:)\s*$/i;

function titleCase(raw: string): string {
  const cleaned = raw.replace(/[_-]+/g, " ").trim();
  if (!cleaned) return "Section";
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

interface RawSection {
  tag: string;
  label: string;
  lines: string[];
}

function splitRaw(lyrics: string): RawSection[] {
  const lines = lyrics.replace(/\r\n/g, "\n").split("\n");
  const sections: RawSection[] = [];
  let current: RawSection | null = null;
  for (const line of lines) {
    const match = TAG_LINE.exec(line);
    if (match) {
      const inner = (match[1] ?? match[2] ?? "section").trim();
      const tag = `[${inner.toLowerCase()}]`;
      current = { tag, label: titleCase(inner), lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { tag: "", label: "Song", lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  }
  return sections.filter((s) => s.tag || s.lines.some((l) => l.trim()));
}

function allocate(weights: number[], durationS: number): Array<{ startS: number; endS: number }> {
  const duration = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
  const total = weights.reduce((sum, n) => sum + n, 0) || 1;
  let cursor = 0;
  return weights.map((weight, i) => {
    const startS = cursor;
    const endS = i === weights.length - 1 ? duration : cursor + (duration * weight) / total;
    cursor = endS;
    return { startS: roundTenth(startS), endS: roundTenth(endS) };
  });
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

export function parseLyricSections(lyrics: string, durationS: number): LyricSection[] {
  const raw = splitRaw(lyrics);
  const tagged = raw.filter((s) => s.tag);
  if (tagged.length === 0) {
    const duration = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
    const startS = roundTenth(duration * 0.2);
    const endS = roundTenth(Math.max(startS + 1, duration * 0.8));
    return [
      {
        index: 0,
        label: "Middle",
        tag: "",
        body: lyrics.trim(),
        startS,
        endS: Math.min(endS, roundTenth(duration)),
        synthetic: true,
      },
    ];
  }
  const weights = tagged.map((s) => Math.max(1, s.lines.filter((l) => l.trim()).length));
  const times = allocate(weights, durationS);
  return tagged.map((s, index) => ({
    index,
    label: s.label,
    tag: s.tag,
    body: s.lines.join("\n").trim(),
    startS: times[index]!.startS,
    endS: times[index]!.endS,
    synthetic: false,
  }));
}

/** The lyrics as three pieces that join to the whole: one section's words, and all around them. */
export interface SectionPieces {
  before: string;
  body: string;
  after: string;
}

/** Empty lines around the words belong to the pieces around them, so they survive a rewrite. */
export function piecesAt(lyrics: string, index: number): SectionPieces | null {
  const lines = lyrics.replace(/\r\n/g, "\n").split("\n");
  const tags = lines.flatMap((line, at) => (TAG_LINE.test(line) ? [at] : []));
  if (tags.length === 0) return index === 0 ? { before: "", body: lines.join("\n"), after: "" } : null;
  const tag = tags[index];
  if (tag === undefined) return null;
  let start = tag + 1;
  let end = tags[index + 1] ?? lines.length;
  while (start < end && !lines[start]!.trim()) start += 1;
  while (end > start && !lines[end - 1]!.trim()) end -= 1;
  if (start === end) start = end = tag + 1;
  return {
    before: `${lines.slice(0, start).join("\n")}\n`,
    body: lines.slice(start, end).join("\n"),
    after: end < lines.length ? `\n${lines.slice(end).join("\n")}` : "",
  };
}

/**
 * Swap one section's words, and leave everything else as it is. Nothing is trimmed:
 * this runs on every key, and a space at the end is the start of the next word.
 */
export function replaceSectionBody(lyrics: string, index: number, body: string): string {
  const pieces = piecesAt(lyrics, index);
  return pieces ? pieces.before + body + pieces.after : lyrics;
}

/** For saving and sending, never while someone types. */
export function tidyLyrics(lyrics: string): string {
  return lyrics
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

export interface EditWindow {
  start: number;
  end: number;
  target: number;
}

/** Clamp a client-proposed repaint range onto the real song duration. */
export function clampRepaintWindow(durationS: number, startS: number, endS: number): EditWindow | null {
  if (!Number.isFinite(durationS) || durationS <= 0) return null;
  const start = Math.max(0, Math.min(durationS, startS));
  const end = Math.max(0, Math.min(durationS, endS));
  if (end - start < 1) return null;
  return { start: roundTenth(start), end: roundTenth(end), target: roundTenth(durationS) };
}

/**
 * Target length for an extend. The queue pads the source by (target - duration)
 * and runs the base model's complete task. See ENGINE_NOTES.
 */
export function extendWindow(durationS: number, extendS: number): EditWindow | { error: string } {
  if (!Number.isFinite(durationS) || durationS <= 0) {
    return { error: "This song has no duration yet, so it can't be extended." };
  }
  if (extendS < 10 || extendS > 120) {
    return { error: "Extend by 10–120 seconds." };
  }
  const target = durationS + extendS;
  if (target > 600) {
    return { error: "That would pass the 10 minute limit. Pick a shorter extend." };
  }
  return {
    start: roundTenth(Math.max(0, durationS - 2)),
    end: roundTenth(target),
    target: roundTenth(target),
  };
}

/** Part of the list of timed lines: from, up to but not including to. */
interface Span {
  from: number;
  to: number;
}

interface Part extends Partial<Span> {
  tag: string;
  /** Its words, line by line, as they are compared. */
  lines: string[];
}

const partsOf = (lyrics: string): Part[] =>
  parseLyricSections(lyrics, 1).map(({ tag, body }) => ({ tag, lines: singableLines(body).map(normalizeLine) }));
const sameWords = (a: Part, b: Part) => a.lines.length > 0 && a.lines.join("\n") === b.lines.join("\n");

/** The sections that were timed, each with its lines. Null when the times do not fit those lyrics. */
function timedParts(timedLyrics: string, timedCount: number): Array<Part & Span> | null {
  const parts = partsOf(timedLyrics);
  const inParts = parts.reduce((sum, part) => sum + part.lines.length, 0);
  // Words before the first tag are timed too, but they are no section.
  const all = singableLines(timedLyrics).length;
  if (inParts === 0 || (timedCount !== all && timedCount !== inParts)) return null;
  let from = timedCount - inParts;
  return parts.map((part) => {
    const span = { from, to: from + part.lines.length };
    from = span.to;
    return { ...part, ...span };
  });
}

/** The same sections in the same order, with other words or another name for one of them. */
function sameStructure(then: Part[], now: Part[]): boolean {
  if (then.length !== now.length) return false;
  const moved = now.some((part, i) => {
    if (sameWords(part, then[i]!)) return false;
    // Words of another section that no longer stand there. A copy of a chorus is no move.
    return then.some((other, j) => j !== i && sameWords(part, other) && !sameWords(now[j]!, other));
  });
  const renamed = now.filter((part, i) => part.tag !== then[i]!.tag);
  return !moved && (renamed.length < 2 || now.every((part, i) => part.tag === then[i]!.tag || sameWords(part, then[i]!)));
}

/**
 * Finds sections by their unchanged words, in the order of the song, so that as many
 * lines as possible are found. A section with more than one possible place, such as
 * one of two equal choruses when the other was removed, is not found.
 */
function findByWords(now: Part[], timed: string[]): Array<Span | null> {
  const fits = (part: Part, at: number) =>
    part.lines.length > 0 && at + part.lines.length <= timed.length && part.lines.every((line, i) => line === timed[at + i]);
  const table = () => Array.from({ length: now.length + 1 }, () => new Array<number>(timed.length + 1).fill(0));
  // The most lines found with the sections before i in the lines before at, and with the rest.
  const until = table();
  const rest = table();
  now.forEach((part, i) => {
    for (let at = 0; at <= timed.length; at += 1) {
      const start = at - part.lines.length;
      until[i + 1]![at] = Math.max(
        until[i]![at]!,
        at > 0 ? until[i + 1]![at - 1]! : 0,
        start >= 0 && fits(part, start) ? until[i]![start]! + part.lines.length : 0,
      );
    }
  });
  for (let i = now.length - 1; i >= 0; i -= 1) {
    const part = now[i]!;
    for (let at = timed.length; at >= 0; at -= 1) {
      rest[i]![at] = Math.max(
        rest[i + 1]![at]!,
        at < timed.length ? rest[i]![at + 1]! : 0,
        fits(part, at) ? rest[i + 1]![at + part.lines.length]! + part.lines.length : 0,
      );
    }
  }
  const best = rest[0]![0]!;
  return now.map((part, i) => {
    const places: number[] = [];
    for (let at = 0; at <= timed.length; at += 1) {
      if (until[i]![at]! + rest[i + 1]![at]! === best) return null; // as good without this section
      if (fits(part, at) && until[i]![at]! + part.lines.length + rest[i + 1]![at + part.lines.length]! === best) places.push(at);
    }
    return places.length === 1 ? { from: places[0]!, to: places[0]! + part.lines.length } : null;
  });
}

/**
 * Which timed lines each section of the lyrics on the page stands for. Null: not known. Empty: nothing is sung there.
 * `timedLyrics` is null when it is not known which lyrics were timed. Then only the words of the timed lines count.
 */
function sungAt(lyrics: string, timedLyrics: string | null, timed: LineTiming[]): Array<Span | null> {
  const now = partsOf(lyrics);
  const then = timedLyrics === null ? null : timedParts(timedLyrics, timed.length);
  if (then && sameStructure(then, now)) return then.map(({ from, to }) => ({ from, to }));

  const found = findByWords(now, timed.map((line) => normalizeLine(line.text)));
  if (!then) return found;
  // What was changed as well lies between two sections that were found.
  const spans = [...found];
  for (let i = 0; i < now.length; ) {
    let next = i;
    while (next < now.length && !found[next]) next += 1;
    const open = now.slice(i, next);
    const left = found[i - 1]?.to ?? 0;
    const right = found[next]?.from ?? timed.length;
    if (open.length === 0) {
      // Shortened, with nothing new beside it: it still stands for the whole section.
      const own = found[i]!;
      const whole = then.find((part) => part.from <= own.from && own.to <= part.to);
      const alone = whole && (found[i - 1] !== null || i === 0) && (found[i + 1] !== null || i + 1 === now.length) && left <= whole.from && (found[i + 1]?.from ?? timed.length) >= whole.to;
      if (alone) spans[i] = { from: whole.from, to: whole.to };
      i += 1;
      continue;
    }
    const free = then.filter((part) => part.from >= left && part.to <= right && part.to > part.from);
    const only = <T extends Part>(list: T[], tag: string) => {
      const same = list.filter((part) => part.tag === tag);
      return same.length === 1 ? same[0]! : null;
    };
    const pairs = open.map((part) =>
      open.length === 1 && free.length === 1 ? free[0]! : only(open, part.tag) ? only(free, part.tag) : null,
    );
    const order = pairs.filter((part) => part !== null).map((part) => part.from);
    if (order.every((from, k) => k === 0 || from > order[k - 1]!)) {
      pairs.forEach((part, k) => {
        if (part) spans[i + k] = { from: part.from, to: part.to };
      });
    }
    i = next;
  }
  return spans;
}

/**
 * The sections of the lyrics on the page, cut where they are sung in the recording.
 * An earlier version stored no lyrics with the times. Then the saved lyrics of the song
 * stand for them, but only when their lines are the timed ones.
 */
export function sectionsForTimeline(
  lyrics: string,
  durationS: number,
  timings: LyricTimings | null,
  savedLyrics: string = lyrics,
): { sections: PlacedSection[]; source: SectionTimingSource } {
  const estimated = parseLyricSections(lyrics, durationS);
  const timedLyrics = timings?.lyrics ?? (timings && areTimedLyrics(savedLyrics, timings.lines) ? savedLyrics : null);
  const spans = timings ? sungAt(lyrics, timedLyrics, timings.lines) : [];
  if (!timings || !spans.some((span) => span && span.to > span.from)) {
    return { sections: estimated.map((section) => ({ ...section, place: "tags" })), source: "estimated" };
  }
  const sections = estimated.map((section, i): PlacedSection => {
    const span = spans[i];
    const lines = span ? timings.lines.slice(span.from, span.to) : [];
    if (lines.length === 0) {
      return { ...section, place: span || singableLines(section.body).length === 0 ? "no-words" : "not-found" };
    }
    const startS = lines[0]!.startS;
    const endS = Math.max(startS + (section.synthetic ? 1 : 0.5), lines.at(-1)!.endS);
    return {
      ...section,
      startS: roundTenth(startS),
      endS: roundTenth(section.synthetic && durationS > 0 ? Math.min(endS, durationS) : endS),
      lines,
      place: lines.some((line) => !line.estimated) ? "heard" : "unheard",
    };
  });
  return { sections, source: timings.source };
}
