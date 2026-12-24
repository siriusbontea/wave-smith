/**
 * lib/art/cover.ts — deterministic procedural cover art (spec §9.4).
 *
 * Pure function: the same art_seed always produces the same art (unit-tested).
 * No image model, no randomness at render time — a seeded PRNG drives a
 * 2–3 colour gradient plus a few geometric overlay shapes, rendered as SVG by
 * components/cover-art.tsx. (SVG over canvas: deterministic, SSR-friendly,
 * scalable, and the palette/shape math here is what the spec asks to be
 * unit-tested — see docs/DECISIONS.md.)
 */

export interface CoverShape {
  kind: "circle" | "rect";
  /** Percentages of the viewBox (0–100). */
  x: number;
  y: number;
  size: number;
  rotate: number;
  hue: number;
  opacity: number;
}

export interface CoverArt {
  /** Gradient direction in degrees. */
  angle: number;
  /** 2–3 HSL gradient stops, darkest last (studio aesthetic). */
  stops: string[];
  shapes: CoverShape[];
}

/** FNV-1a over the seed string → uint32 PRNG seed (stable across runs). */
function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — small, fast, deterministic PRNG. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function coverArt(seed: string): CoverArt {
  const rng = mulberry32(hashSeed(seed));
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;

  const baseHue = Math.floor(rng() * 360);
  // Analogous or complementary second hue for cohesion.
  const scheme = pick(["analogous", "complementary", "triad"] as const);
  const hue2 =
    scheme === "complementary"
      ? (baseHue + 180) % 360
      : scheme === "triad"
        ? (baseHue + 120) % 360
        : (baseHue + 30 + Math.floor(rng() * 30)) % 360;

  const sat = 55 + Math.floor(rng() * 25); // 55–80
  const threeStop = rng() > 0.5;
  const stops = [
    `hsl(${baseHue} ${sat}% ${28 + Math.floor(rng() * 12)}%)`,
    ...(threeStop ? [`hsl(${(baseHue + hue2) / 2} ${sat}% 22%)`] : []),
    `hsl(${hue2} ${sat}% ${10 + Math.floor(rng() * 8)}%)`, // darkest last
  ];

  const shapeCount = 2 + Math.floor(rng() * 3); // 2–4
  const shapes: CoverShape[] = Array.from({ length: shapeCount }, () => ({
    kind: pick(["circle", "rect"] as const),
    x: Math.floor(rng() * 100),
    y: Math.floor(rng() * 100),
    size: 20 + Math.floor(rng() * 45),
    rotate: Math.floor(rng() * 90),
    hue: pick([baseHue, hue2]),
    opacity: 0.06 + rng() * 0.12,
  }));

  return { angle: Math.floor(rng() * 360), stops, shapes };
}

// ── Alternative cover styles (Look & Feel lab) ──────────────────────────────
// Same contract as coverArt(): pure, seeded, no randomness at render time.
// Each song keeps its own two hues in every style, so switching style changes
// the drawing, not the song's identity.

/** The two seeded hues a song's cover is built from (0–360). */
export function coverHues(seed: string): { base: number; second: number } {
  const rng = mulberry32(hashSeed(`${seed}:hues`));
  const base = Math.floor(rng() * 360);
  const spread = [40, 120, 180][Math.floor(rng() * 3)]!;
  return { base, second: (base + spread) % 360 };
}

export interface CoverBlob {
  x: number;
  y: number;
  r: number;
  hue: number;
  light: number;
}

/** "mesh": soft overlapping colour fields, like a blurred gradient mesh. */
export function coverMesh(seed: string): { background: string; blobs: CoverBlob[] } {
  const rng = mulberry32(hashSeed(`${seed}:mesh`));
  const { base, second } = coverHues(seed);
  const hues = [base, second, (base + second) / 2, (second + 60) % 360];
  const blobs: CoverBlob[] = Array.from({ length: 5 }, (_, i) => ({
    x: Math.floor(rng() * 100),
    y: Math.floor(rng() * 100),
    r: 45 + Math.floor(rng() * 40),
    hue: hues[i % hues.length]!,
    light: 45 + Math.floor(rng() * 25),
  }));
  return { background: `hsl(${base} 60% 14%)`, blobs };
}

export interface CoverRing {
  r: number;
  width: number;
  opacity: number;
  hue: number;
}

/** "rings": concentric grooves around an off-centre label, like a record. */
export function coverRings(seed: string): {
  background: [string, string];
  cx: number;
  cy: number;
  label: string;
  rings: CoverRing[];
} {
  const rng = mulberry32(hashSeed(`${seed}:rings`));
  const { base, second } = coverHues(seed);
  const cx = 30 + Math.floor(rng() * 40);
  const cy = 30 + Math.floor(rng() * 40);
  const count = 7 + Math.floor(rng() * 5); // 7–11
  const rings: CoverRing[] = Array.from({ length: count }, (_, i) => ({
    r: 12 + i * (6 + rng() * 3),
    width: 0.6 + rng() * 2.4,
    opacity: 0.25 + rng() * 0.5,
    hue: i % 2 === 0 ? base : second,
  }));
  return {
    background: [`hsl(${base} 45% 16%)`, `hsl(${second} 50% 8%)`],
    cx,
    cy,
    label: `hsl(${second} 80% 62%)`,
    rings,
  };
}

/** "bars": a mirrored level meter — the song as a row of peaks. */
export function coverBars(seed: string): {
  background: [string, string];
  colors: [string, string];
  /** Bar heights as a fraction of the cover (0.1–0.9). */
  heights: number[];
} {
  const rng = mulberry32(hashSeed(`${seed}:bars`));
  const { base, second } = coverHues(seed);
  const count = 13;
  // A smooth-ish envelope reads as music; pure noise reads as static.
  const phase = rng() * Math.PI * 2;
  const heights = Array.from({ length: count }, (_, i) => {
    const envelope = 0.5 + 0.35 * Math.sin(phase + (i / count) * Math.PI * (1.5 + rng()));
    return Math.min(0.9, Math.max(0.1, envelope * (0.6 + rng() * 0.6)));
  });
  return {
    background: [`hsl(${base} 55% 12%)`, `hsl(${second} 55% 7%)`],
    colors: [`hsl(${base} 85% 64%)`, `hsl(${second} 85% 60%)`],
    heights,
  };
}
