/**
 * lib/music.ts — small shared music vocabulary (client + server safe).
 *
 * The engine takes a time signature as a single digit ("2" | "3" | "4" | "6",
 * docs/ENGINE_NOTES.md §3). People read metres, not digits, so every screen
 * shows the same label for the same value — "6" is six-eight, not "6/4".
 */

export const TIME_SIGNATURES = [
  { value: "2", label: "2/4" },
  { value: "3", label: "3/4" },
  { value: "4", label: "4/4" },
  { value: "6", label: "6/8" },
] as const;

export type TimeSignatureValue = (typeof TIME_SIGNATURES)[number]["value"];

export function isTimeSignature(v: string): v is TimeSignatureValue {
  return TIME_SIGNATURES.some((t) => t.value === v);
}

/** "6" → "6/8"; unknown values are shown as they are. */
export function timeSignatureLabel(v: string): string {
  return TIME_SIGNATURES.find((t) => t.value === v)?.label ?? v;
}
