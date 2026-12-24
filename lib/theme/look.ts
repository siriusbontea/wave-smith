/**
 * lib/theme/look.ts — the "look": every adjustable look-and-feel setting.
 *
 * One Look object fully describes how Wavesmith is skinned: colour, type,
 * shape, density, surfaces, backdrop, motion, cover-art style and shell
 * layout. The Look & Feel lab edits a Look live; lib/theme/css.ts turns it
 * into CSS variables + data attributes; presets below are the starting
 * directions. Once a direction is locked in, the chosen Looks become the
 * user-facing "theme" options.
 *
 * Everything here is pure data and pure functions (no DOM, no React) so it is
 * unit-testable and safe to import from server and client code alike.
 *
 * Colours are expressed in OKLCH (lightness 0–1, chroma 0–~0.37, hue 0–360):
 * changing the hue keeps perceived brightness, which is what makes a single
 * "accent hue" slider usable.
 */
import { fontMeta, isFontId } from "./fonts-meta";

export const LOOK_VERSION = 1;

export const MODES = ["dark", "light", "system"] as const;
export const SURFACES = ["bordered", "flat", "raised", "glass"] as const;
export const CTA_STYLES = ["solid", "gradient", "glow", "outline"] as const;
export const BUTTON_SHAPES = ["match", "pill"] as const;
export const BACKDROPS = ["none", "glow", "aurora", "grid", "dots", "scanlines"] as const;
export const MOTIONS = ["off", "subtle", "lively"] as const;
export const ART_STYLES = ["shapes", "mesh", "rings", "bars"] as const;
export const NAVS = ["top", "side"] as const;
export const WIDTHS = ["cozy", "wide"] as const;
export const PLAYERS = ["bar", "floating"] as const;
export const HEADING_CASES = ["none", "uppercase"] as const;

export type Mode = (typeof MODES)[number];
export type SurfaceStyle = (typeof SURFACES)[number];
export type CtaStyle = (typeof CTA_STYLES)[number];
export type ButtonShape = (typeof BUTTON_SHAPES)[number];
export type BackdropKind = (typeof BACKDROPS)[number];
export type Motion = (typeof MOTIONS)[number];
export type ArtStyle = (typeof ART_STYLES)[number];
export type NavPlacement = (typeof NAVS)[number];
export type ContentWidth = (typeof WIDTHS)[number];
export type PlayerStyle = (typeof PLAYERS)[number];
export type HeadingCase = (typeof HEADING_CASES)[number];

export interface Look {
  version: number;
  name: string;
  /** The mode this look was designed for. Both modes always work. */
  mode: Mode;
  color: {
    /** Brand accent: buttons, progress, focus rings, the waveform. */
    accentHue: number;
    accentChroma: number;
    /** Accent lightness in dark mode / light mode (tuned separately so the
     *  accent stays readable on both backgrounds). */
    accentLightDark: number;
    accentLightLight: number;
    /** Second hue, used with the accent for gradients, glow and backdrops. */
    accent2Hue: number;
    /** Tint applied to every grey (backgrounds, cards, borders, text). */
    neutralHue: number;
    neutralChroma: number;
    /** Dark-mode background lightness (lower = deeper black). */
    depth: number;
    /** Light-mode background lightness (lower = more "paper"). */
    paper: number;
    /** Strength of secondary text and borders (1 = default). */
    contrast: number;
  };
  type: {
    display: string;
    body: string;
    mono: string;
    /** Multiplier on the root font size — scales the whole interface. */
    scale: number;
    headingWeight: number;
    /** Heading letter-spacing in em. */
    headingTracking: number;
    headingCase: HeadingCase;
    /** Body line-height. */
    leading: number;
  };
  shape: {
    /** Corner radius in rem. */
    radius: number;
    /** Border thickness of cards and panels in px. */
    border: number;
    buttons: ButtonShape;
  };
  /** Multiplier on Tailwind's spacing unit: <1 compact, >1 roomy. */
  density: number;
  surface: {
    style: SurfaceStyle;
    /** Shadow strength 0–1. */
    shadow: number;
  };
  /** Treatment of the one primary action per screen (the Forge button). */
  cta: CtaStyle;
  backdrop: {
    kind: BackdropKind;
    strength: number;
    /** Film-grain overlay 0–1. */
    grain: number;
  };
  motion: Motion;
  art: ArtStyle;
  layout: {
    nav: NavPlacement;
    width: ContentWidth;
    player: PlayerStyle;
  };
}

/** Slider ranges, shared by the lab UI and normalizeLook (single source). */
export const RANGES = {
  accentHue: { min: 0, max: 360, step: 1 },
  accentChroma: { min: 0, max: 0.32, step: 0.005 },
  accentLightDark: { min: 0.55, max: 0.95, step: 0.005 },
  accentLightLight: { min: 0.2, max: 0.7, step: 0.005 },
  accent2Hue: { min: 0, max: 360, step: 1 },
  neutralHue: { min: 0, max: 360, step: 1 },
  neutralChroma: { min: 0, max: 0.06, step: 0.001 },
  depth: { min: 0.06, max: 0.26, step: 0.005 },
  paper: { min: 0.92, max: 1, step: 0.005 },
  contrast: { min: 0.7, max: 1.4, step: 0.01 },
  scale: { min: 0.85, max: 1.2, step: 0.01 },
  headingWeight: { min: 100, max: 900, step: 50 },
  headingTracking: { min: -0.06, max: 0.12, step: 0.005 },
  leading: { min: 1.2, max: 1.9, step: 0.05 },
  radius: { min: 0, max: 1.75, step: 0.025 },
  border: { min: 0, max: 3, step: 0.5 },
  density: { min: 0.8, max: 1.25, step: 0.01 },
  shadow: { min: 0, max: 1, step: 0.05 },
  backdropStrength: { min: 0, max: 1, step: 0.05 },
  grain: { min: 0, max: 1, step: 0.05 },
} as const;

/** The look the app shipped with before the lab existed (neutral grey +
 *  Geist). It stays the default until a new direction is locked in, and is
 *  the baseline every other preset is compared against. */
export const CLASSIC: Look = {
  version: LOOK_VERSION,
  name: "Classic",
  mode: "dark",
  color: {
    accentHue: 0,
    accentChroma: 0,
    accentLightDark: 0.92,
    accentLightLight: 0.205,
    accent2Hue: 0,
    neutralHue: 0,
    neutralChroma: 0,
    depth: 0.145,
    paper: 1,
    contrast: 1,
  },
  type: {
    display: "geist",
    body: "geist",
    mono: "geist-mono",
    scale: 1,
    headingWeight: 600,
    headingTracking: -0.025,
    headingCase: "none",
    leading: 1.5,
  },
  shape: { radius: 0.625, border: 1, buttons: "match" },
  density: 1,
  surface: { style: "bordered", shadow: 0 },
  cta: "solid",
  backdrop: { kind: "none", strength: 0, grain: 0 },
  motion: "subtle",
  art: "shapes",
  layout: { nav: "top", width: "cozy", player: "bar" },
};

export interface Preset {
  id: string;
  /** One line shown under the name in the lab. */
  blurb: string;
  look: Look;
}

/** Starting directions. Each is deliberately far from the others so the
 *  differences are easy to react to; fine-tune any of them in the lab. */
export const PRESETS: readonly Preset[] = [
  { id: "classic", blurb: "The original neutral grey. Baseline for comparison.", look: CLASSIC },
  {
    id: "studio",
    blurb: "Studio purple with waveform green. Soft, modern, focused.",
    look: {
      ...CLASSIC,
      name: "Studio Violet",
      mode: "dark",
      color: {
        accentHue: 293,
        accentChroma: 0.2,
        accentLightDark: 0.7,
        accentLightLight: 0.52,
        accent2Hue: 165,
        neutralHue: 275,
        neutralChroma: 0.02,
        depth: 0.15,
        paper: 0.985,
        contrast: 1,
      },
      type: {
        display: "sora",
        body: "inter",
        mono: "jetbrains-mono",
        scale: 1,
        headingWeight: 600,
        headingTracking: -0.03,
        headingCase: "none",
        leading: 1.5,
      },
      shape: { radius: 0.875, border: 1, buttons: "match" },
      density: 1.04,
      surface: { style: "raised", shadow: 0.6 },
      cta: "gradient",
      backdrop: { kind: "glow", strength: 0.7, grain: 0.15 },
      motion: "subtle",
      art: "mesh",
      layout: { nav: "side", width: "cozy", player: "floating" },
    },
  },
  {
    id: "neon",
    blurb: "Synthwave: hot pink and cyan on indigo, wide uppercase type.",
    look: {
      ...CLASSIC,
      name: "Neon Tape",
      mode: "dark",
      color: {
        accentHue: 350,
        accentChroma: 0.25,
        accentLightDark: 0.7,
        accentLightLight: 0.56,
        accent2Hue: 205,
        neutralHue: 290,
        neutralChroma: 0.045,
        depth: 0.13,
        paper: 0.975,
        contrast: 1.05,
      },
      type: {
        display: "unbounded",
        body: "space-grotesk",
        mono: "space-mono",
        scale: 1,
        headingWeight: 700,
        headingTracking: 0.01,
        headingCase: "uppercase",
        leading: 1.5,
      },
      shape: { radius: 0.375, border: 1, buttons: "match" },
      density: 1,
      surface: { style: "bordered", shadow: 0.3 },
      cta: "glow",
      backdrop: { kind: "grid", strength: 0.8, grain: 0.2 },
      motion: "lively",
      art: "bars",
      layout: { nav: "top", width: "cozy", player: "bar" },
    },
  },
  {
    id: "analog",
    blurb: "Warm paper, burnt orange, a serif with character. Light by default.",
    look: {
      ...CLASSIC,
      name: "Warm Analog",
      mode: "light",
      color: {
        accentHue: 45,
        accentChroma: 0.16,
        accentLightDark: 0.76,
        accentLightLight: 0.56,
        accent2Hue: 85,
        neutralHue: 75,
        neutralChroma: 0.018,
        depth: 0.17,
        paper: 0.965,
        contrast: 1.05,
      },
      type: {
        display: "fraunces",
        body: "dm-sans",
        mono: "plex-mono",
        scale: 1.02,
        headingWeight: 600,
        headingTracking: -0.02,
        headingCase: "none",
        leading: 1.6,
      },
      shape: { radius: 1, border: 1, buttons: "match" },
      density: 1.06,
      surface: { style: "bordered", shadow: 0.25 },
      cta: "solid",
      backdrop: { kind: "none", strength: 0, grain: 0.5 },
      motion: "subtle",
      art: "rings",
      layout: { nav: "top", width: "cozy", player: "floating" },
    },
  },
  {
    id: "zine",
    blurb: "Black, white and one red. Square corners, heavy type, no effects.",
    look: {
      ...CLASSIC,
      name: "Paper Zine",
      mode: "light",
      color: {
        accentHue: 27,
        accentChroma: 0.23,
        accentLightDark: 0.68,
        accentLightLight: 0.58,
        accent2Hue: 27,
        neutralHue: 0,
        neutralChroma: 0,
        depth: 0.11,
        paper: 1,
        contrast: 1.3,
      },
      type: {
        display: "bricolage",
        body: "inter",
        mono: "jetbrains-mono",
        scale: 1,
        headingWeight: 800,
        headingTracking: -0.04,
        headingCase: "uppercase",
        leading: 1.5,
      },
      shape: { radius: 0, border: 2, buttons: "match" },
      density: 1,
      surface: { style: "bordered", shadow: 0 },
      cta: "solid",
      backdrop: { kind: "dots", strength: 0.5, grain: 0 },
      motion: "off",
      art: "bars",
      layout: { nav: "top", width: "cozy", player: "bar" },
    },
  },
  {
    id: "aurora",
    blurb: "Frosted glass over slow northern lights. Rounded and airy.",
    look: {
      ...CLASSIC,
      name: "Aurora Glass",
      mode: "dark",
      color: {
        accentHue: 172,
        accentChroma: 0.15,
        accentLightDark: 0.82,
        accentLightLight: 0.52,
        accent2Hue: 262,
        neutralHue: 235,
        neutralChroma: 0.03,
        depth: 0.14,
        paper: 0.98,
        contrast: 1,
      },
      type: {
        display: "outfit",
        body: "outfit",
        mono: "geist-mono",
        scale: 1.02,
        headingWeight: 500,
        headingTracking: -0.01,
        headingCase: "none",
        leading: 1.55,
      },
      shape: { radius: 1.25, border: 1, buttons: "pill" },
      density: 1.08,
      surface: { style: "glass", shadow: 0.5 },
      cta: "gradient",
      backdrop: { kind: "aurora", strength: 0.9, grain: 0.1 },
      motion: "lively",
      art: "mesh",
      layout: { nav: "side", width: "cozy", player: "floating" },
    },
  },
  {
    id: "mainstage",
    blurb: "Festival poster: coral to amber on black, bold display type.",
    look: {
      ...CLASSIC,
      name: "Mainstage",
      mode: "dark",
      color: {
        accentHue: 25,
        accentChroma: 0.21,
        accentLightDark: 0.72,
        accentLightLight: 0.55,
        accent2Hue: 75,
        neutralHue: 30,
        neutralChroma: 0.008,
        depth: 0.1,
        paper: 0.99,
        contrast: 1.05,
      },
      type: {
        display: "righteous",
        body: "poppins",
        mono: "space-mono",
        scale: 1,
        headingWeight: 400,
        headingTracking: 0,
        headingCase: "none",
        leading: 1.55,
      },
      shape: { radius: 1, border: 1, buttons: "pill" },
      density: 1.04,
      surface: { style: "raised", shadow: 0.7 },
      cta: "gradient",
      backdrop: { kind: "glow", strength: 0.6, grain: 0.1 },
      motion: "lively",
      art: "rings",
      layout: { nav: "top", width: "cozy", player: "floating" },
    },
  },
] as const;

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}

// ── Normalisation ────────────────────────────────────────────────────────────

function num(value: unknown, range: { min: number; max: number }, fallback: number): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(range.max, Math.max(range.min, n));
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function font(value: unknown, fallback: string): string {
  return isFontId(value) ? value : fallback;
}

/**
 * Turn anything (an imported JSON file, an old saved look, a hand-edited
 * blob) into a valid Look: unknown keys are dropped, missing or invalid
 * values fall back to `base`, numbers are clamped to their slider range.
 * Never throws — a bad import degrades to the base look, it can't break the UI.
 */
export function normalizeLook(input: unknown, base: Look = CLASSIC): Look {
  const src = obj(input);
  const color = obj(src.color);
  const type = obj(src.type);
  const shape = obj(src.shape);
  const surface = obj(src.surface);
  const backdrop = obj(src.backdrop);
  const layout = obj(src.layout);

  const display = font(type.display, base.type.display);
  const displayMeta = fontMeta(display);
  // A face with one weight (e.g. Righteous) can't render a 700 heading —
  // clamp so the browser doesn't synthesise a smeared fake bold.
  const headingWeight = Math.min(
    displayMeta?.maxWeight ?? 900,
    Math.max(
      displayMeta?.minWeight ?? 100,
      num(type.headingWeight, RANGES.headingWeight, base.type.headingWeight),
    ),
  );

  return {
    version: LOOK_VERSION,
    name:
      typeof src.name === "string" && src.name.trim() ? src.name.trim().slice(0, 40) : base.name,
    mode: oneOf(src.mode, MODES, base.mode),
    color: {
      accentHue: num(color.accentHue, RANGES.accentHue, base.color.accentHue),
      accentChroma: num(color.accentChroma, RANGES.accentChroma, base.color.accentChroma),
      accentLightDark: num(color.accentLightDark, RANGES.accentLightDark, base.color.accentLightDark),
      accentLightLight: num(
        color.accentLightLight,
        RANGES.accentLightLight,
        base.color.accentLightLight,
      ),
      accent2Hue: num(color.accent2Hue, RANGES.accent2Hue, base.color.accent2Hue),
      neutralHue: num(color.neutralHue, RANGES.neutralHue, base.color.neutralHue),
      neutralChroma: num(color.neutralChroma, RANGES.neutralChroma, base.color.neutralChroma),
      depth: num(color.depth, RANGES.depth, base.color.depth),
      paper: num(color.paper, RANGES.paper, base.color.paper),
      contrast: num(color.contrast, RANGES.contrast, base.color.contrast),
    },
    type: {
      display,
      body: font(type.body, base.type.body),
      mono: font(type.mono, base.type.mono),
      scale: num(type.scale, RANGES.scale, base.type.scale),
      headingWeight,
      headingTracking: num(type.headingTracking, RANGES.headingTracking, base.type.headingTracking),
      headingCase: oneOf(type.headingCase, HEADING_CASES, base.type.headingCase),
      leading: num(type.leading, RANGES.leading, base.type.leading),
    },
    shape: {
      radius: num(shape.radius, RANGES.radius, base.shape.radius),
      border: num(shape.border, RANGES.border, base.shape.border),
      buttons: oneOf(shape.buttons, BUTTON_SHAPES, base.shape.buttons),
    },
    density: num(src.density, RANGES.density, base.density),
    surface: {
      style: oneOf(surface.style, SURFACES, base.surface.style),
      shadow: num(surface.shadow, RANGES.shadow, base.surface.shadow),
    },
    cta: oneOf(src.cta, CTA_STYLES, base.cta),
    backdrop: {
      kind: oneOf(backdrop.kind, BACKDROPS, base.backdrop.kind),
      strength: num(backdrop.strength, RANGES.backdropStrength, base.backdrop.strength),
      grain: num(backdrop.grain, RANGES.grain, base.backdrop.grain),
    },
    motion: oneOf(src.motion, MOTIONS, base.motion),
    art: oneOf(src.art, ART_STYLES, base.art),
    layout: {
      nav: oneOf(layout.nav, NAVS, base.layout.nav),
      width: oneOf(layout.width, WIDTHS, base.layout.width),
      player: oneOf(layout.player, PLAYERS, base.layout.player),
    },
  };
}
