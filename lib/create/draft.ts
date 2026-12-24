/**
 * lib/create/draft.ts — the Create page's unsent song, kept outside the page.
 *
 * The form used to hold everything in component state, so a trip to the
 * Library (or a reload) threw away a half-written prompt and lyrics. The draft
 * now lives in a small Zustand store: it survives navigation because the store
 * is a module singleton, and survives a reload because every change is copied
 * to localStorage.
 *
 * Data flow: CreateForm reads fields → set(patch) → store + localStorage.
 * On a fresh page load the store starts from DEFAULT_DRAFT (so the server and
 * first client render agree) and CreateForm calls hydrate() once mounted.
 */
"use client";

import { create } from "zustand";

export interface CreateDraft {
  prompt: string;
  instrumental: boolean;
  /** "auto" or seconds as a string (select value). */
  duration: string;
  variations: number;
  lyrics: string;
  styleTags: string;
  bpm: string;
  keyScale: string;
  timeSignature: string;
  seed: string;
  explicitLyrics: boolean;
  tab: "simple" | "advanced";
}

export const DEFAULT_DRAFT: CreateDraft = {
  prompt: "",
  instrumental: false,
  duration: "auto",
  variations: 2,
  lyrics: "",
  styleTags: "",
  bpm: "",
  keyScale: "auto",
  timeSignature: "auto",
  seed: "",
  explicitLyrics: false,
  tab: "simple",
};

const STORAGE_KEY = "ws-create-draft";

/** Accept only known keys with the right primitive type — storage is
 *  user-editable and may hold a draft written by an older version. */
export function normalizeDraft(raw: unknown): CreateDraft {
  const out: CreateDraft = { ...DEFAULT_DRAFT };
  if (!raw || typeof raw !== "object") return out;
  const src = raw as Record<string, unknown>;
  const target = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_DRAFT) as Array<keyof CreateDraft>) {
    const value = src[key];
    if (typeof value === typeof DEFAULT_DRAFT[key]) target[key] = value;
  }
  if (out.tab !== "simple" && out.tab !== "advanced") out.tab = "simple";
  out.variations = Math.min(4, Math.max(1, Math.round(out.variations) || 1));
  return out;
}

interface DraftState extends CreateDraft {
  hydrated: boolean;
  hydrate: () => void;
  set: (patch: Partial<CreateDraft>) => void;
  clear: () => void;
}

function pickDraft(state: DraftState): CreateDraft {
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_DRAFT)) out[key] = state[key as keyof CreateDraft];
  return out as unknown as CreateDraft;
}

function save(draft: CreateDraft): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    /* storage full or blocked — the draft still lives for this session */
  }
}

export const useCreateDraft = create<DraftState>((set, get) => ({
  ...DEFAULT_DRAFT,
  hydrated: false,

  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    let stored: unknown = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      stored = raw ? JSON.parse(raw) : null;
    } catch {
      stored = null;
    }
    set({ ...(stored ? normalizeDraft(stored) : {}), hydrated: true });
  },

  set: (patch) => {
    set(patch);
    save(pickDraft(get()));
  },

  clear: () => {
    set({ ...DEFAULT_DRAFT });
    save(DEFAULT_DRAFT);
  },
}));
