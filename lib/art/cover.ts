/**
 * lib/art/cover.ts — deterministic procedural cover art (spec §9.4).
 *
 * Pure function: the same art_seed always produces the same art (unit-tested).
 * No image model, no randomness at render time — a seeded PRNG drives a
 * 2–3 colour gradient plus a few geometric overlay shapes, rendered as SVG by
 * components/cover-art.tsx. (SVG over canvas: deterministic, SSR-friendly,
 * scalable, and the palette/shape math here is what the spec asks to be
 * unit-tested — see docs/DECISIONS.md.)
 *
 * A look (lib/theme) can ask for another drawing and pass a tint. The seed still
 * decides everything else, so one song has one cover in each look. Without a
 * tint, coverArt() draws what it always drew.
 */
import type { CoverTint } from "@/lib/theme/palette";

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
  /** Saturation of the shapes, in percent. */
  shapeSat: number;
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

/** Below this a look is near grey: songs keep their hues, faintly. */
const GREY = 0.2;

/** Halfway between two hues, the short way round. */
function between(a: number, b: number): number {
  return (a + ((((b - a) % 360) + 540) % 360 - 180) / 2 + 360) % 360;
}

/** A song's two hues: near the look's when it has a tint, else its own. */
export function coverHues(seed: string, tint: CoverTint | null = null): { base: number; second: number } {
  const rng = mulberry32(hashSeed(`${seed}:hues`));
  const near = (hue: number) => (Math.round(hue + rng() * 50 - 25) + 360) % 360;
  if (tint && tint.strength >= GREY) {
    const pair = [near(tint.hue), near(tint.hue2)] as const;
    return rng() > 0.5 ? { base: pair[0], second: pair[1] } : { base: pair[1], second: pair[0] };
  }
  const base = Math.floor(rng() * 360);
  return { base, second: (base + [40, 120, 180][Math.floor(rng() * 3)]!) % 360 };
}

export function coverArt(seed: string, tint: CoverTint | null = null): CoverArt {
  const rng = mulberry32(hashSeed(seed));
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)]!;

  const ownHue = Math.floor(rng() * 360);
  // Analogous or complementary second hue for cohesion.
  const scheme = pick(["analogous", "complementary", "triad"] as const);
  const ownHue2 =
    scheme === "complementary"
      ? (ownHue + 180) % 360
      : scheme === "triad"
        ? (ownHue + 120) % 360
        : (ownHue + 30 + Math.floor(rng() * 30)) % 360;
  const tinted = tint && tint.strength >= GREY ? coverHues(seed, tint) : null;
  const baseHue = tinted?.base ?? ownHue;
  const hue2 = tinted?.second ?? ownHue2;
  const middle = tinted ? between(baseHue, hue2) : (baseHue + hue2) / 2;

  const own = 55 + Math.floor(rng() * 25); // 55–80
  const sat = Math.round(own * (tint?.strength ?? 1));
  const threeStop = rng() > 0.5;
  const stops = [
    `hsl(${baseHue} ${sat}% ${28 + Math.floor(rng() * 12)}%)`,
    ...(threeStop ? [`hsl(${middle} ${sat}% 22%)`] : []),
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

  return { angle: Math.floor(rng() * 360), stops, shapes, shapeSat: Math.round(70 * (tint?.strength ?? 1)) };
}

/** An HSL colour with the look's strength applied to its saturation. */
function paint(tint: CoverTint | null, hue: number, sat: number, light: number): string {
  return `hsl(${Math.round(hue)} ${Math.round(sat * (tint?.strength ?? 1))}% ${light}%)`;
}

/** Soft overlapping fields of colour. */
export function coverMesh(seed: string, tint: CoverTint | null = null) {
  const rng = mulberry32(hashSeed(`${seed}:mesh`));
  const { base, second } = coverHues(seed, tint);
  const hues = [base, second, between(base, second)];
  return {
    background: paint(tint, base, 60, 14),
    blobs: Array.from({ length: 5 }, (_, i) => ({
      x: Math.floor(rng() * 100),
      y: Math.floor(rng() * 100),
      r: 45 + Math.floor(rng() * 40),
      color: paint(tint, hues[i % hues.length]!, 75, 38 + Math.floor(rng() * 25)),
    })),
  };
}

/** Grooves around an off-centre label, like a record. */
export function coverRings(seed: string, tint: CoverTint | null = null) {
  const rng = mulberry32(hashSeed(`${seed}:rings`));
  const { base, second } = coverHues(seed, tint);
  return {
    background: [paint(tint, base, 45, 16), paint(tint, second, 50, 8)] as const,
    cx: 30 + Math.floor(rng() * 40),
    cy: 30 + Math.floor(rng() * 40),
    label: paint(tint, second, 80, 62),
    rings: Array.from({ length: 7 + Math.floor(rng() * 5) }, (_, i) => ({
      r: 12 + i * (6 + rng() * 3),
      width: 0.6 + rng() * 2.4,
      opacity: 0.25 + rng() * 0.5,
      color: paint(tint, i % 2 === 0 ? base : second, 75, 68),
    })),
  };
}

/** A mirrored level meter. Heights are a fraction of the cover, 0.1–0.9. */
export function coverBars(seed: string, tint: CoverTint | null = null) {
  const rng = mulberry32(hashSeed(`${seed}:bars`));
  const { base, second } = coverHues(seed, tint);
  // A smooth rise and fall reads as music. Pure noise reads as static.
  const phase = rng() * Math.PI * 2;
  return {
    background: [paint(tint, base, 55, 12), paint(tint, second, 55, 7)] as const,
    colors: [paint(tint, base, 85, 64), paint(tint, second, 85, 60)] as const,
    heights: Array.from({ length: 13 }, (_, i) => {
      const envelope = 0.5 + 0.35 * Math.sin(phase + (i / 13) * Math.PI * (1.5 + rng()));
      return Math.min(0.9, Math.max(0.1, envelope * (0.6 + rng() * 0.6)));
    }),
  };
}
