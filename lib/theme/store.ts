/**
 * lib/theme/store.ts — the live look, owned by one Zustand store.
 *
 * The Look & Feel lab writes here; everything that needs to react to a look
 * change (the document's CSS variables, cover art, the waveform colours)
 * reads from here. Persistence is deliberately browser-local for now
 * (localStorage): looks are still being explored, and exporting/importing
 * JSON is how a finished look is handed over to be locked in as a theme.
 *
 * Data flow:
 *   lab control → patch()/setLook() → state.look
 *     → applyLookToDocument(): rewrite <style id="ws-look">, set data-ws-*
 *       attributes on <html>, cache {css, attrs} + the Look in localStorage
 *     → next page load: the inline boot script (lib/theme/css.ts) re-applies
 *       the cache before paint; hydrate() then restores the Look itself.
 *
 * The store starts from the default look on both server and client, so the
 * first client render matches the server HTML; hydrate() runs after mount.
 */
"use client";

import { create } from "zustand";
import { buildLook, STORAGE, STYLE_ELEMENT_ID } from "./css";
import { CLASSIC, type Look, normalizeLook, presetById } from "./look";

export const DEFAULT_LOOK: Look = CLASSIC;

interface LookState {
  look: Look;
  /** Id of the preset the current look started from (null once imported). */
  basePresetId: string | null;
  /** User-named looks saved from the lab, keyed by name. */
  saved: Record<string, Look>;
  /** True once the browser copy has been read (avoids clobbering it). */
  hydrated: boolean;
  /** The lab is offered at all (dev builds, or switched on by the user). */
  labEnabled: boolean;
  labOpen: boolean;

  hydrate: () => void;
  setLook: (look: Look, basePresetId?: string | null) => void;
  /** Change one setting by path, e.g. patch("color.accentHue", 210). */
  patch: (path: string, value: string | number) => void;
  applyPreset: (id: string) => void;
  resetToBase: () => void;
  saveAs: (name: string) => void;
  removeSaved: (name: string) => void;
  /** Returns an error message, or null when the import succeeded. */
  importJson: (text: string) => string | null;
  setLabOpen: (open: boolean) => void;
  enableLab: () => void;
}

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked — the look still applies for this session */
  }
}

/** Push a look into the live document and cache it for the next load. */
export function applyLookToDocument(look: Look, basePresetId: string | null): void {
  if (typeof document === "undefined") return;
  const { css, attrs } = buildLook(look);
  let style = document.getElementById(STYLE_ELEMENT_ID);
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(attrs)) root.setAttribute(`data-ws-${key}`, value);
  writeJson(STORAGE.built, { css, attrs });
  writeJson(STORAGE.look, { look, basePresetId });
}

function setPath(look: Look, path: string, value: string | number): Look {
  const keys = path.split(".");
  // Structured clone keeps this generic; a Look is small plain data.
  const next = structuredClone(look) as unknown as Record<string, unknown>;
  let cursor = next;
  for (const key of keys.slice(0, -1)) {
    const child = cursor[key];
    if (!child || typeof child !== "object") return look;
    cursor = child as Record<string, unknown>;
  }
  cursor[keys.at(-1)!] = value;
  // normalizeLook clamps numbers and rejects unknown enum values, so a
  // control can never push the look into an invalid state.
  return normalizeLook(next, look);
}

export const useLook = create<LookState>((set, get) => ({
  look: DEFAULT_LOOK,
  basePresetId: "classic",
  saved: {},
  hydrated: false,
  labEnabled: false,
  labOpen: false,

  hydrate: () => {
    if (get().hydrated || typeof window === "undefined") return;
    const stored = readJson(STORAGE.look) as { look?: unknown; basePresetId?: unknown } | null;
    const savedRaw = readJson(STORAGE.saved);
    const saved: Record<string, Look> = {};
    if (savedRaw && typeof savedRaw === "object") {
      for (const [name, value] of Object.entries(savedRaw as Record<string, unknown>)) {
        saved[name] = normalizeLook(value);
      }
    }
    const look = stored?.look ? normalizeLook(stored.look) : DEFAULT_LOOK;
    const basePresetId =
      typeof stored?.basePresetId === "string" ? stored.basePresetId : stored?.look ? null : "classic";

    const params = new URLSearchParams(window.location.search);
    const labFlag = params.get("lab");
    if (labFlag === "1") writeJson(STORAGE.lab, "1");
    if (labFlag === "0") writeJson(STORAGE.lab, "0");
    const labStored = readJson(STORAGE.lab);
    // On by default while developing; opt-in (Settings or ?lab=1) otherwise.
    const labEnabled =
      labStored === "1" || (labStored !== "0" && process.env.NODE_ENV !== "production");

    set({ look, basePresetId, saved, hydrated: true, labEnabled, labOpen: labFlag === "1" });
    // Only touch the document when the user actually has a stored look — a
    // first-time visitor keeps the server-rendered default untouched.
    if (stored?.look) applyLookToDocument(look, basePresetId);
  },

  setLook: (look, basePresetId = get().basePresetId) => {
    const normalized = normalizeLook(look);
    set({ look: normalized, basePresetId });
    applyLookToDocument(normalized, basePresetId);
  },

  patch: (path, value) => {
    const next = setPath(get().look, path, value);
    set({ look: next });
    applyLookToDocument(next, get().basePresetId);
  },

  applyPreset: (id) => {
    const preset = presetById(id);
    if (!preset) return;
    get().setLook(preset.look, id);
  },

  resetToBase: () => {
    const id = get().basePresetId ?? "classic";
    get().applyPreset(presetById(id) ? id : "classic");
  },

  saveAs: (name) => {
    const clean = name.trim().slice(0, 40);
    if (!clean) return;
    const look = { ...get().look, name: clean };
    const saved = { ...get().saved, [clean]: look };
    set({ saved, look });
    writeJson(STORAGE.saved, saved);
    applyLookToDocument(look, get().basePresetId);
  },

  removeSaved: (name) => {
    const saved = { ...get().saved };
    delete saved[name];
    set({ saved });
    writeJson(STORAGE.saved, saved);
  },

  importJson: (text) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return "That isn't valid JSON.";
    }
    if (!parsed || typeof parsed !== "object" || !("color" in parsed) || !("type" in parsed)) {
      return "That doesn't look like a Wavesmith look file.";
    }
    get().setLook(normalizeLook(parsed), null);
    return null;
  },

  setLabOpen: (open) => set({ labOpen: open }),

  enableLab: () => {
    writeJson(STORAGE.lab, "1");
    set({ labEnabled: true, labOpen: true });
  },
}));
