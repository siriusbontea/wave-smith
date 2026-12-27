/**
 * lib/theme/store.ts — the look chosen in this browser, in one Zustand store.
 *
 * Kept in localStorage, not in the settings table: a paired phone is its own
 * browser, so it keeps its own look. Colours are remembered per look and per
 * mode, so trying another look does not lose them.
 *
 * Data flow: Settings → choose()/pick()/reset() → document and localStorage →
 * state, which cover art and the waveform follow. State starts at the app's own
 * look on the server and in the browser, so the first render matches;
 * hydrate() reads the stored choice after that.
 */
"use client";

import { create } from "zustand";
import { isHex } from "./color";
import { buildPicked, hasPicks, lookAttrs, type ModePicks, pickedCss, STORAGE_KEY, STYLE_ID } from "./css";
import { DEFAULT_LOOK, lookById, LOOKS, type Mode, MODES } from "./look";
import type { Picks } from "./palette";

export interface Choice {
  id: string;
  /** Picked colours by look id. */
  picks: Record<string, ModePicks>;
}

interface LookState extends Choice {
  /** False when this browser refused to store the choice. */
  saved: boolean;
  hydrate: () => void;
  choose: (id: string) => void;
  pick: (mode: Mode, key: keyof Picks, hex: string) => void;
  /** Back to the look's own colours: one of them, or both. */
  reset: (mode: Mode, key?: keyof Picks) => void;
}

/** Written by the first version of the looks. Nothing reads it. */
const OLD_STORAGE_KEY = "ws-look-built";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Stored text may be old or edited by hand: keep what is valid, drop the rest. */
export function readChoice(value: unknown): Choice {
  const src = record(value);
  const picks: Choice["picks"] = {};
  for (const { id } of LOOKS) {
    for (const mode of MODES) {
      const stored = record(record(record(src.picks)[id])[mode]);
      const clean: Picks = {
        ...(isHex(stored.accent) ? { accent: stored.accent } : {}),
        ...(isHex(stored.background) ? { background: stored.background } : {}),
      };
      if (hasPicks(clean)) picks[id] = { ...picks[id], [mode]: clean };
    }
  }
  return { id: lookById(src.id).id, picks };
}

function stored(): Choice {
  try {
    return readChoice(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return readChoice(null);
  }
}

/** Returns whether the browser kept the choice for next time. */
function applyToPage({ id, picks }: Choice): boolean {
  const look = lookById(id);
  const built = buildPicked(look, picks[id]);
  const css = pickedCss(built);
  const attrs = lookAttrs(look, css !== "");
  const style = document.getElementById(STYLE_ID);
  if (style && style.textContent !== css) style.textContent = css;
  const root = document.documentElement;
  for (const { name } of [...root.attributes]) {
    if (name.startsWith("data-ws-") && !(name.slice(8) in attrs)) root.removeAttribute(name);
  }
  for (const [key, value] of Object.entries(attrs)) root.setAttribute(`data-ws-${key}`, value);
  try {
    if (id === DEFAULT_LOOK.id && Object.keys(picks).length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ id, picks, built }));
    return true;
  } catch {
    // Storage is full or blocked: the look holds until a reload. The app's own
    // look needs no storing, so nothing is lost then.
    return id === DEFAULT_LOOK.id && Object.keys(picks).length === 0;
  }
}

export const useLook = create<LookState>((set, get) => {
  // The page changes first, so whoever reacts to the state reads new colours.
  const commit = (choice: Choice) => {
    const saved = applyToPage(choice);
    set({ ...choice, saved });
  };
  return {
    id: DEFAULT_LOOK.id,
    picks: {},
    saved: true,
    hydrate: () => {
      try {
        window.localStorage.removeItem(OLD_STORAGE_KEY);
      } catch {
        // Storage is blocked, so there is nothing to clear.
      }
      commit(stored());
    },
    choose: (id) => commit({ id: lookById(id).id, picks: get().picks }),
    pick: (mode, key, hex) => {
      if (!isHex(hex)) return;
      const { id, picks } = get();
      const look = picks[id];
      commit(readChoice({ id, picks: { ...picks, [id]: { ...look, [mode]: { ...look?.[mode], [key]: hex } } } }));
    },
    reset: (mode, key) => {
      const { id, picks } = get();
      const look = picks[id];
      const next = key ? { ...look?.[mode], [key]: undefined } : {};
      commit(readChoice({ id, picks: { ...picks, [id]: { ...look, [mode]: next } } }));
    },
  };
});
