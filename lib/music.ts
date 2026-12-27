/**
 * lib/music.ts — small shared music vocabulary (client and server).
 *
 * The engine takes a time signature as one digit (docs/ENGINE_NOTES.md §3).
 * People read metres, not digits, so every screen shows the same label for the
 * same value: "6" is six-eight, not "6/4".
 */
export const TIME_SIGNATURES = [
  { value: "2", label: "2/4" },
  { value: "3", label: "3/4" },
  { value: "4", label: "4/4" },
  { value: "6", label: "6/8" },
] as const;

export type TimeSignature = (typeof TIME_SIGNATURES)[number]["value"];

export function isTimeSignature(value: unknown): value is TimeSignature {
  return TIME_SIGNATURES.some((t) => t.value === value);
}

/** Selectable keys: note × ASCII accidental × mode (42 entries). The engine's
 *  full vocabulary also accepts Unicode ♯/♭ (70 total, M0) — plans coming back
 *  from the LM are normalized to ASCII so they always match this list. */
export const KEY_SCALES: readonly string[] = ["A", "B", "C", "D", "E", "F", "G"].flatMap((note) =>
  ["", "#", "b"].flatMap((accidental) => ["major", "minor"].map((mode) => `${note}${accidental} ${mode}`)),
);
