/**
 * lib/theme/fonts-meta.ts — the font catalogue the Look & Feel lab offers.
 *
 * Pure data (no next/font import) so the store, the CSS builder and the unit
 * tests can all read it. The actual font files are declared in
 * lib/theme/fonts.ts, which must stay in step with this list: every id here
 * needs a loader there that exposes the same CSS variable.
 *
 * All faces are fetched at BUILD time by next/font and served from the app
 * itself afterwards — no runtime font requests (the local-first promise).
 */

export type FontCategory = "sans" | "display" | "serif" | "mono";

export interface FontMeta {
  id: string;
  label: string;
  category: FontCategory;
  /** CSS variable set on <html> by the matching next/font loader. */
  cssVar: string;
  /** Weights the face really has; the lab clamps heading weight to these. */
  minWeight: number;
  maxWeight: number;
}

const SANS_FALLBACK = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const SERIF_FALLBACK = "ui-serif, Georgia, 'Times New Roman', serif";
const MONO_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

export const FONTS: readonly FontMeta[] = [
  // ── Sans: quiet, readable, good for body text ──
  { id: "geist", label: "Geist", category: "sans", cssVar: "--f-geist", minWeight: 100, maxWeight: 900 },
  { id: "inter", label: "Inter", category: "sans", cssVar: "--f-inter", minWeight: 100, maxWeight: 900 },
  { id: "manrope", label: "Manrope", category: "sans", cssVar: "--f-manrope", minWeight: 200, maxWeight: 800 },
  { id: "outfit", label: "Outfit", category: "sans", cssVar: "--f-outfit", minWeight: 100, maxWeight: 900 },
  { id: "sora", label: "Sora", category: "sans", cssVar: "--f-sora", minWeight: 100, maxWeight: 800 },
  { id: "dm-sans", label: "DM Sans", category: "sans", cssVar: "--f-dm-sans", minWeight: 100, maxWeight: 900 },
  { id: "poppins", label: "Poppins", category: "sans", cssVar: "--f-poppins", minWeight: 400, maxWeight: 700 },
  { id: "space-grotesk", label: "Space Grotesk", category: "sans", cssVar: "--f-space-grotesk", minWeight: 300, maxWeight: 700 },
  // ── Display: personality for headings ──
  { id: "bricolage", label: "Bricolage Grotesque", category: "display", cssVar: "--f-bricolage", minWeight: 200, maxWeight: 800 },
  { id: "syne", label: "Syne", category: "display", cssVar: "--f-syne", minWeight: 400, maxWeight: 800 },
  { id: "unbounded", label: "Unbounded", category: "display", cssVar: "--f-unbounded", minWeight: 200, maxWeight: 900 },
  { id: "righteous", label: "Righteous", category: "display", cssVar: "--f-righteous", minWeight: 400, maxWeight: 400 },
  { id: "syncopate", label: "Syncopate", category: "display", cssVar: "--f-syncopate", minWeight: 400, maxWeight: 700 },
  // ── Serif ──
  { id: "fraunces", label: "Fraunces", category: "serif", cssVar: "--f-fraunces", minWeight: 100, maxWeight: 900 },
  { id: "playfair", label: "Playfair Display", category: "serif", cssVar: "--f-playfair", minWeight: 400, maxWeight: 900 },
  { id: "instrument-serif", label: "Instrument Serif", category: "serif", cssVar: "--f-instrument-serif", minWeight: 400, maxWeight: 400 },
  { id: "abril", label: "Abril Fatface", category: "serif", cssVar: "--f-abril", minWeight: 400, maxWeight: 400 },
  // ── Mono: lyrics editor, timers, technical readouts ──
  { id: "geist-mono", label: "Geist Mono", category: "mono", cssVar: "--f-geist-mono", minWeight: 100, maxWeight: 900 },
  { id: "jetbrains-mono", label: "JetBrains Mono", category: "mono", cssVar: "--f-jetbrains-mono", minWeight: 100, maxWeight: 800 },
  { id: "space-mono", label: "Space Mono", category: "mono", cssVar: "--f-space-mono", minWeight: 400, maxWeight: 700 },
  { id: "plex-mono", label: "IBM Plex Mono", category: "mono", cssVar: "--f-plex-mono", minWeight: 400, maxWeight: 600 },
] as const;

const BY_ID = new Map(FONTS.map((f) => [f.id, f]));

export function fontMeta(id: string): FontMeta | undefined {
  return BY_ID.get(id);
}

export function isFontId(id: unknown): id is string {
  return typeof id === "string" && BY_ID.has(id);
}

/** Full font-family value for a font id, with a category-appropriate fallback
 *  stack (so text stays legible while a face is still downloading). */
export function fontStack(id: string): string {
  const meta = BY_ID.get(id);
  if (!meta) return SANS_FALLBACK;
  const fallback =
    meta.category === "mono" ? MONO_FALLBACK : meta.category === "serif" ? SERIF_FALLBACK : SANS_FALLBACK;
  return `var(${meta.cssVar}), ${fallback}`;
}
