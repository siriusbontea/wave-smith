/**
 * lib/create/draft.ts — the unsent song on the Create page.
 *
 * Kept outside the page, so a trip to the Library does not lose it, and copied
 * to this browser's own storage, so a reload does not either. It is never sent
 * anywhere: a paired phone has its own browser and so its own draft, and the
 * library export is made by the server, which never sees it.
 *
 * Forge does not clear it, because people change a word and forge again.
 * "Start over" does.
 *
 * One rule covers every button: before it replaces a field, what was in the
 * field becomes a step, unless a button had put it there. Undo and Redo swap a
 * step with the fields. Steps are stored with the draft and go away only at a
 * forge, or oldest first above MAX_STEPS. So no button can lose typed words.
 *
 * On a page load the store starts empty, like the server's HTML, and
 * CreateForm calls hydrate() once it is on screen.
 */
"use client";

import { create } from "zustand";
import { VOCAL_LANGUAGES } from "@/lib/lyrics/language";
import { isTimeSignature, KEY_SCALES, TIME_SIGNATURES, type TimeSignature } from "@/lib/music";

export const DURATIONS = [
  { value: "auto", label: "Auto" },
  { value: "30", label: "30 seconds" },
  { value: "60", label: "1 minute" },
  { value: "120", label: "2 minutes" },
  { value: "180", label: "3 minutes" },
  { value: "300", label: "5 minutes" },
] as const;

export interface CreateDraft {
  prompt: string;
  lyrics: string;
  styleTags: string;
  instrumental: boolean;
  explicitLyrics: boolean;
  /** "auto" or a language code. */
  vocalLanguage: string;
  /** "auto" or seconds. */
  duration: string;
  variations: number;
  bpm: string;
  keyScale: string;
  timeSignature: string;
  seed: string;
  tab: "simple" | "advanced";
}

export const EMPTY_DRAFT: CreateDraft = {
  prompt: "",
  lyrics: "",
  styleTags: "",
  instrumental: false,
  explicitLyrics: false,
  vocalLanguage: "auto",
  duration: "auto",
  variations: 2,
  bpm: "",
  keyScale: "auto",
  timeSignature: "auto",
  seed: "",
  tab: "simple",
};

export const DRAFT_KEY = "wavesmith.createDraft";
const FIELDS = Object.keys(EMPTY_DRAFT) as Array<keyof CreateDraft>;

/** Values the page can show. Storage can be edited, or be from another version. */
const ALLOWED: Partial<Record<keyof CreateDraft, (value: unknown) => boolean>> = {
  vocalLanguage: (v) => v === "auto" || (VOCAL_LANGUAGES as readonly unknown[]).includes(v),
  duration: (v) => DURATIONS.some((d) => d.value === v),
  variations: (v) => [1, 2, 3, 4].includes(v as number),
  keyScale: (v) => v === "auto" || KEY_SCALES.includes(v as string),
  timeSignature: (v) => v === "auto" || isTimeSignature(v),
  tab: (v) => v === "simple" || v === "advanced",
};

/** How much of one field is stored. Far more than Forge uses; the page says so above it. */
export const KEPT_CHARS = 50_000;

/** The fields in `stored` that the page can show, cut to length. */
function readFields(stored: unknown): Partial<CreateDraft> {
  if (!stored || typeof stored !== "object") return {};
  const from = stored as Record<string, unknown>;
  const known = FIELDS.filter((key) => typeof from[key] === typeof EMPTY_DRAFT[key] && (ALLOWED[key]?.(from[key]) ?? true));
  return cut(Object.fromEntries(known.map((key) => [key, from[key]])));
}

function cut(fields: Partial<CreateDraft>): Partial<CreateDraft> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      typeof value === "string" ? value.slice(0, KEPT_CHARS) : value,
    ]),
  );
}

function parse(raw: string | null): unknown {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    // Not ours, or damaged. Start empty.
    return null;
  }
}

export function readDraft(raw: string | null): CreateDraft {
  return { ...EMPTY_DRAFT, ...readFields(parse(raw)) };
}

/** The tab alone is not something to lose. */
export function isEmptyDraft(draft: CreateDraft): boolean {
  return FIELDS.every((key) => key === "tab" || draft[key] === EMPTY_DRAFT[key]);
}

function fieldsOf(state: CreateDraft): CreateDraft {
  return Object.fromEntries(FIELDS.map((key) => [key, state[key]])) as unknown as CreateDraft;
}

function whole(raw: string, min: number, max: number): number | undefined {
  const n = raw.trim() ? Math.round(Number(raw)) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
}

export interface SongSettings {
  bpm?: number;
  keyScale?: string;
  timeSignature?: TimeSignature;
  seed?: number;
  durationS?: number;
}

/** The settings a request carries, within the engine's limits. What is on Auto is left out. */
export function songSettings(draft: CreateDraft): SongSettings {
  const bpm = whole(draft.bpm, 30, 300);
  const seed = whole(draft.seed, 0, 0xffffffff);
  return {
    ...(bpm === undefined ? {} : { bpm }),
    ...(draft.keyScale === "auto" ? {} : { keyScale: draft.keyScale }),
    ...(isTimeSignature(draft.timeSignature) ? { timeSignature: draft.timeSignature } : {}),
    ...(seed === undefined ? {} : { seed }),
    ...(draft.duration === "auto" ? {} : { durationS: Number(draft.duration) }),
  };
}

/** Back to Auto: the settings that Simple does not show. */
export const NO_SETTINGS = {
  bpm: EMPTY_DRAFT.bpm,
  keyScale: EMPTY_DRAFT.keyScale,
  timeSignature: EMPTY_DRAFT.timeSignature,
  seed: EMPTY_DRAFT.seed,
} satisfies Partial<CreateDraft>;

/**
 * For the Simple tab: the settings behind the other tab that a song would be
 * made with, in words. Read from songSettings(), so it names what is sent and
 * nothing else. Null when there are none.
 */
export function hiddenSettings(draft: CreateDraft): string | null {
  const { bpm, keyScale, timeSignature, seed } = songSettings(draft);
  const hidden = [
    bpm === undefined ? null : `${bpm} BPM`,
    keyScale ?? null,
    TIME_SIGNATURES.find((t) => t.value === timeSignature)?.label ?? null,
    seed === undefined ? null : `seed ${seed}`,
  ].filter((part) => part !== null);
  return hidden.length > 0 ? hidden.join(", ") : null;
}

/** What a button replaced, and Undo can bring back. */
export interface DraftStep {
  id: number;
  values: Partial<CreateDraft>;
  /** The fields named in `values` still hold what a button put there. Typing in one ends that. */
  fresh: boolean;
  /** What the writer said about its text. True only while `fresh`. */
  notice: string | null;
}

export const MAX_STEPS = 20;
let nextId = 1;

/** The steps stored beside the draft, oldest first. */
export function readSteps(raw: string | null, which: "past" | "future" = "past"): DraftStep[] {
  const stored = (parse(raw) as Record<string, unknown> | null)?.[which];
  if (!Array.isArray(stored)) return [];
  return (stored as unknown[]).slice(-MAX_STEPS).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { values, fresh, notice } = item as Record<string, unknown>;
    const fields = readFields(values);
    if (Object.keys(fields).length === 0) return [];
    return [{ id: nextId++, values: fields, fresh: fresh === true, notice: typeof notice === "string" ? notice.slice(0, 500) : null }];
  });
}

function keysOf(values: Partial<CreateDraft>): Array<keyof CreateDraft> {
  return Object.keys(values) as Array<keyof CreateDraft>;
}

function differs(step: DraftStep, now: CreateDraft): boolean {
  return keysOf(step.values).some((key) => step.values[key] !== now[key]);
}

/** The newest step that would change something. */
export function nextStep(steps: DraftStep[], now: CreateDraft): DraftStep | null {
  return steps.findLast((step) => differs(step, now)) ?? null;
}

const SETTING_NAMES: Partial<Record<keyof CreateDraft, string>> = {
  instrumental: "Instrumental switch",
  explicitLyrics: "Explicit switch",
  vocalLanguage: "language",
  duration: "length",
  variations: "number of variations",
  bpm: "BPM",
  keyScale: "key",
  timeSignature: "time signature",
  seed: "seed",
};

/** The first words, to recognise a text by. */
function quote(text: string): string {
  const letters = Array.from(text.slice(0, 200).replace(/\s+/g, " ").trim());
  return `\u201c${letters.length > 32 ? `${letters.slice(0, 31).join("").trimEnd()}…` : letters.join("")}\u201d`;
}

/**
 * What a step would bring back, by its own first words. It says nothing about
 * how the text was replaced, so it is true however old the step is.
 */
export function stepText(step: DraftStep, now: CreateDraft): string {
  const changed = FIELDS.filter((key) => key in step.values && step.values[key] !== now[key]);
  const parts: string[] = [];
  const text = (key: "prompt" | "lyrics" | "styleTags", before: string, empty: string) => {
    if (!changed.includes(key)) return;
    const value = step.values[key] ?? "";
    parts.push(value.trim() ? before + quote(value) : empty);
  };
  text("prompt", "", "an empty description");
  text("lyrics", "the lyrics ", "an empty lyrics box");
  text("styleTags", "the style ", "an empty style box");
  const names = changed.flatMap((key) => SETTING_NAMES[key] ?? []);
  if (names.length > 0) parts.push(`the earlier ${list(names)}`);
  return list(parts);
}

function list(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? "");
}

interface DraftState extends CreateDraft {
  hydrated: boolean;
  /** The draft and its steps are in this browser's storage right now. */
  kept: boolean;
  /** What Undo brings back, newest last. */
  past: DraftStep[];
  /** What Undo took out of the fields, for Redo. The next change moves it to `past`. */
  future: DraftStep[];
  hydrate: () => void;
  /** Typing, or a choice made by hand. */
  set: (patch: Partial<CreateDraft>) => void;
  /** Any button that fills fields. `more`: another go at what the last one filled counts as the same step. */
  replace: (patch: Partial<CreateDraft>, options?: { more?: boolean; notice?: string | null }) => void;
  clear: () => void;
  undo: () => void;
  redo: () => void;
  /** A song was sent off while these steps were there. They are done with. */
  forged: (then: readonly number[]) => void;
}

/** Returns whether all of it is in storage afterwards. */
function save(draft: CreateDraft, past: DraftStep[], future: DraftStep[]): boolean {
  try {
    if (isEmptyDraft(draft) && past.length + future.length === 0) {
      window.localStorage.removeItem(DRAFT_KEY);
      return false;
    }
    const cutStep = (step: DraftStep) => ({ ...step, values: cut(step.values) });
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ ...cut(draft), past: past.map(cutStep), future: future.map(cutStep) }),
    );
    return true;
  } catch {
    // Full or blocked. The page says so, and the draft lives until it is closed.
    return false;
  }
}

function pick(draft: CreateDraft, keys: Array<keyof CreateDraft>): Partial<CreateDraft> {
  return Object.fromEntries(keys.map((key) => [key, draft[key]]));
}

/** Redo ends at the next change. What it held stays within Undo's reach, unless a button had made it. */
function settle({ past, future }: Pick<DraftState, "past" | "future">): DraftStep[] {
  return [...past, ...future.filter((step) => !step.fresh)];
}

/** Swaps the newest useful step of `from` with the fields, and puts it on `to`. */
function swap(from: DraftStep[], to: DraftStep[], now: CreateDraft) {
  const step = nextStep(from, now);
  if (!step) return null;
  const back = { ...step, id: nextId++, values: pick(now, keysOf(step.values)) };
  // Steps above it hold exactly what is in the fields already.
  return { values: step.values, from: from.slice(0, from.indexOf(step)), to: [...to, back] };
}

export const useCreateDraft = create<DraftState>((set, get) => {
  const change = (patch: Partial<CreateDraft>, past: DraftStep[], future: DraftStep[] = []) => {
    const draft = { ...fieldsOf(get()), ...patch };
    const capped = past.slice(Math.max(0, past.length + future.length - MAX_STEPS));
    set({ ...draft, past: capped, future, kept: save(draft, capped, future) });
  };
  return {
    ...EMPTY_DRAFT,
    hydrated: false,
    kept: false,
    past: [],
    future: [],

    hydrate: () => {
      if (get().hydrated) return;
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(DRAFT_KEY);
      } catch {
        // Blocked: nothing was kept.
      }
      const draft = readDraft(raw);
      const past = readSteps(raw);
      const future = readSteps(raw, "future");
      const found = !isEmptyDraft(draft) || past.length + future.length > 0;
      set({ hydrated: true, ...(found ? { ...draft, past, future, kept: true } : {}) });
    },

    set: (patch) => {
      const keys = keysOf(patch);
      // Looking at the other tab changes nothing.
      if (keys.every((key) => key === "tab")) return change(patch, get().past, get().future);
      const past = settle(get()).map((step) => (keys.some((key) => key in step.values) ? { ...step, fresh: false } : step));
      change(patch, past);
    },

    replace: (patch, { more = false, notice = null } = {}) => {
      const now = fieldsOf(get());
      const changed = keysOf(patch).filter((key) => patch[key] !== now[key]);
      const past = settle(get());
      const last = past.at(-1);
      if (more && last?.fresh && keysOf(patch).some((key) => key in last.values)) {
        const values = { ...pick(now, changed), ...last.values };
        change(patch, [...past.slice(0, -1), { id: nextId++, values, fresh: true, notice }]);
      } else if (changed.length > 0) {
        change(patch, [...past, { id: nextId++, values: pick(now, changed), fresh: true, notice }]);
      }
    },

    clear: () => {
      const keys = FIELDS.filter((key) => key !== "tab");
      const values = pick(fieldsOf(get()), keys);
      change(pick(EMPTY_DRAFT, keys), [...settle(get()), { id: nextId++, values, fresh: true, notice: null }]);
    },

    undo: () => {
      const done = swap(get().past, get().future, fieldsOf(get()));
      if (done) change(done.values, done.from, done.to);
    },

    redo: () => {
      const done = swap(get().future, get().past, fieldsOf(get()));
      if (done) change(done.values, done.to, done.from);
    },

    forged: (then) => {
      const later = (step: DraftStep) => !then.includes(step.id);
      change({}, get().past.filter(later), get().future.filter(later));
    },
  };
});
