/**
 * lib/theme/look.ts — the looks somebody can choose in Settings.
 *
 * The first entry is the app's own look. Its colours are a copy of the tables
 * in app/globals.css (a test keeps the two equal) and its `style` is null: while
 * it is chosen and no colour is changed, nothing is added to the page.
 * The others are a colour recipe plus a style. lib/theme/palette.ts turns those
 * into colours that have been checked for contrast, and lib/theme/css.ts turns
 * the result into CSS.
 *
 * Plain data, no DOM and no React, so tests, server and browser share it.
 */
import type { Oklch } from "./color";

export type Mode = "dark" | "light";
export const MODES: readonly Mode[] = ["dark", "light"];

/** Every colour variable the screens use, named as in app/globals.css. */
export const TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
] as const;
export type Token = (typeof TOKENS)[number];
export type Colors = Record<Token, Oklch>;

export interface Recipe {
  /** Buttons, progress, focus rings, the waveform. */
  accent: { h: number; c: number; dark: number; light: number };
  /** Second hue, used with the accent for gradients, backdrops and covers. */
  accent2Hue: number;
  /** Tint of every grey: backgrounds, panels, borders, text. */
  neutral: { h: number; c: number; /** Light mode, when `c` is too much there. */ cLight?: number };
  /** Background lightness in dark and in light mode. */
  background: { dark: number; light: number };
  /** Strength of quieter text and borders. 1 is normal. */
  contrast: number;
}

export type Backdrop = "none" | "glow" | "aurora" | "grid" | "dots";
export type ArtStyle = "shapes" | "mesh" | "rings" | "bars";

export interface LookStyle {
  fonts: { display: string; body: string; mono: string };
  heading: { weight: number; tracking: number; caps: boolean };
  lineHeight: number;
  /** Corner radius in rem. */
  radius: number;
  /** Panel border in px. */
  border: number;
  /** Multiplier on Tailwind's spacing unit. */
  spacing: number;
  buttons: "match" | "pill";
  surface: "bordered" | "raised" | "glass";
  shadow: number;
  /** How the Forge button is filled. */
  cta: "solid" | "gradient" | "glow";
  /** `strength` and `grain` are 0–1. */
  backdrop: { kind: Backdrop; strength: number; grain: number };
  motion: "off" | "subtle" | "lively";
  nav: "top" | "side";
  player: "bar" | "floating";
}

interface LookBase {
  id: string;
  name: string;
  /** One line under the name in Settings. */
  blurb: string;
  art: ArtStyle;
}
export type Look = LookBase &
  ({ colors: Record<Mode, Colors>; style: null } | { recipe: Recipe; style: LookStyle });

const o = (l: number, c: number, h: number, a?: number): Oklch => (a === undefined ? { l, c, h } : { l, c, h, a });

const WAVESMITH: Look = {
  id: "wavesmith",
  name: "Wavesmith",
  blurb: "The standard look. Warm and quiet.",
  art: "shapes",
  style: null,
  colors: {
    light: {
      background: o(0.975, 0.012, 85),
      foreground: o(0.22, 0.03, 55),
      card: o(0.995, 0.006, 85),
      "card-foreground": o(0.22, 0.03, 55),
      popover: o(0.995, 0.006, 85),
      "popover-foreground": o(0.22, 0.03, 55),
      primary: o(0.52, 0.13, 48),
      "primary-foreground": o(0.98, 0.01, 85),
      secondary: o(0.94, 0.02, 80),
      "secondary-foreground": o(0.28, 0.03, 55),
      muted: o(0.94, 0.015, 80),
      "muted-foreground": o(0.45, 0.03, 55),
      accent: o(0.93, 0.03, 75),
      "accent-foreground": o(0.28, 0.03, 55),
      destructive: o(0.55, 0.2, 27),
      border: o(0.88, 0.02, 75),
      input: o(0.88, 0.02, 75),
      ring: o(0.52, 0.13, 48),
    },
    dark: {
      background: o(0.17, 0.02, 55),
      foreground: o(0.96, 0.015, 85),
      card: o(0.22, 0.02, 55),
      "card-foreground": o(0.96, 0.015, 85),
      popover: o(0.22, 0.02, 55),
      "popover-foreground": o(0.96, 0.015, 85),
      primary: o(0.82, 0.12, 78),
      "primary-foreground": o(0.22, 0.04, 55),
      secondary: o(0.28, 0.02, 55),
      "secondary-foreground": o(0.96, 0.015, 85),
      muted: o(0.28, 0.02, 55),
      "muted-foreground": o(0.75, 0.02, 80),
      accent: o(0.32, 0.03, 60),
      "accent-foreground": o(0.96, 0.015, 85),
      destructive: o(0.7, 0.17, 25),
      border: o(0.96, 0.02, 85, 0.12),
      input: o(0.96, 0.02, 85, 0.16),
      ring: o(0.82, 0.12, 78),
    },
  },
};

const SANS = "ui-sans-serif, system-ui, sans-serif";
const SERIF = "ui-serif, Georgia, serif";
const MONO = "ui-monospace, Menlo, Consolas, monospace";
/** The family names the bundled font packages use (lib/theme/fonts.ts). */
const FONT = {
  geist: "var(--font-sans)",
  inter: `'Inter Variable', ${SANS}`,
  outfit: `'Outfit Variable', ${SANS}`,
  sora: `'Sora Variable', ${SANS}`,
  dmSans: `'DM Sans Variable', ${SANS}`,
  poppins: `'Poppins', ${SANS}`,
  spaceGrotesk: `'Space Grotesk Variable', ${SANS}`,
  bricolage: `'Bricolage Grotesque Variable', ${SANS}`,
  unbounded: `'Unbounded Variable', ${SANS}`,
  righteous: `'Righteous', ${SANS}`,
  fraunces: `'Fraunces Variable', ${SERIF}`,
  geistMono: `'Geist Mono Variable', ${MONO}`,
  jetbrains: `'JetBrains Mono Variable', ${MONO}`,
  spaceMono: `'Space Mono', ${MONO}`,
  plexMono: `'IBM Plex Mono', ${MONO}`,
} as const;

export const LOOKS: readonly Look[] = [
  WAVESMITH,
  {
    id: "classic",
    name: "Classic",
    blurb: "Neutral grey. Nothing competes with the music.",
    art: "shapes",
    recipe: {
      accent: { h: 0, c: 0, dark: 0.92, light: 0.205 },
      accent2Hue: 0,
      neutral: { h: 0, c: 0 },
      background: { dark: 0.145, light: 1 },
      contrast: 1,
    },
    style: {
      fonts: { display: FONT.geist, body: FONT.geist, mono: FONT.geistMono },
      heading: { weight: 600, tracking: -0.025, caps: false },
      lineHeight: 1.5,
      radius: 0.625,
      border: 1,
      spacing: 1,
      buttons: "match",
      surface: "bordered",
      shadow: 0,
      cta: "solid",
      backdrop: { kind: "none", strength: 0, grain: 0 },
      motion: "subtle",
      nav: "top",
      player: "bar",
    },
  },
  {
    id: "studio",
    name: "Studio Violet",
    blurb: "Soft purple with a touch of green.",
    art: "mesh",
    recipe: {
      accent: { h: 293, c: 0.2, dark: 0.7, light: 0.52 },
      accent2Hue: 165,
      neutral: { h: 275, c: 0.02 },
      background: { dark: 0.15, light: 0.985 },
      contrast: 1,
    },
    style: {
      fonts: { display: FONT.sora, body: FONT.inter, mono: FONT.jetbrains },
      heading: { weight: 600, tracking: -0.03, caps: false },
      lineHeight: 1.5,
      radius: 0.875,
      border: 1,
      spacing: 1.04,
      buttons: "match",
      surface: "raised",
      shadow: 0.6,
      cta: "gradient",
      backdrop: { kind: "glow", strength: 0.7, grain: 0.15 },
      motion: "subtle",
      nav: "side",
      player: "floating",
    },
  },
  {
    id: "neon",
    name: "Neon Tape",
    blurb: "Hot pink and cyan on indigo, in wide capitals.",
    art: "bars",
    recipe: {
      accent: { h: 350, c: 0.25, dark: 0.7, light: 0.56 },
      accent2Hue: 205,
      neutral: { h: 290, c: 0.045 },
      background: { dark: 0.13, light: 0.975 },
      contrast: 1.05,
    },
    style: {
      fonts: { display: FONT.unbounded, body: FONT.spaceGrotesk, mono: FONT.spaceMono },
      heading: { weight: 700, tracking: 0.01, caps: true },
      lineHeight: 1.5,
      radius: 0.375,
      border: 1,
      spacing: 1,
      buttons: "match",
      surface: "bordered",
      shadow: 0.3,
      cta: "glow",
      backdrop: { kind: "grid", strength: 0.8, grain: 0.2 },
      motion: "lively",
      nav: "top",
      player: "bar",
    },
  },
  {
    id: "analog",
    name: "Warm Analog",
    blurb: "Paper, burnt orange, and a serif with character.",
    art: "rings",
    recipe: {
      accent: { h: 45, c: 0.16, dark: 0.76, light: 0.56 },
      accent2Hue: 85,
      neutral: { h: 75, c: 0.018 },
      background: { dark: 0.17, light: 0.965 },
      contrast: 1.05,
    },
    style: {
      fonts: { display: FONT.fraunces, body: FONT.dmSans, mono: FONT.plexMono },
      heading: { weight: 600, tracking: -0.02, caps: false },
      lineHeight: 1.6,
      radius: 1,
      border: 1,
      spacing: 1.06,
      buttons: "match",
      surface: "bordered",
      shadow: 0.25,
      cta: "solid",
      backdrop: { kind: "none", strength: 0, grain: 0.5 },
      motion: "subtle",
      nav: "top",
      player: "floating",
    },
  },
  {
    id: "zine",
    name: "Paper Zine",
    blurb: "Black, white and one red. Square and loud.",
    art: "bars",
    recipe: {
      accent: { h: 27, c: 0.23, dark: 0.68, light: 0.58 },
      accent2Hue: 27,
      neutral: { h: 0, c: 0 },
      background: { dark: 0.11, light: 1 },
      contrast: 1.3,
    },
    style: {
      fonts: { display: FONT.bricolage, body: FONT.inter, mono: FONT.jetbrains },
      heading: { weight: 800, tracking: -0.04, caps: true },
      lineHeight: 1.5,
      radius: 0,
      border: 2,
      spacing: 1,
      buttons: "match",
      surface: "bordered",
      shadow: 0,
      cta: "solid",
      backdrop: { kind: "dots", strength: 0.5, grain: 0 },
      motion: "off",
      nav: "top",
      player: "bar",
    },
  },
  {
    id: "aurora",
    name: "Aurora Glass",
    blurb: "Frosted glass over slow northern lights.",
    art: "mesh",
    recipe: {
      accent: { h: 172, c: 0.15, dark: 0.82, light: 0.52 },
      accent2Hue: 262,
      neutral: { h: 235, c: 0.03, cLight: 0.01 },
      background: { dark: 0.14, light: 0.98 },
      contrast: 1,
    },
    style: {
      fonts: { display: FONT.outfit, body: FONT.outfit, mono: FONT.geistMono },
      heading: { weight: 500, tracking: -0.01, caps: false },
      lineHeight: 1.55,
      radius: 1.25,
      border: 1,
      spacing: 1.08,
      buttons: "pill",
      surface: "glass",
      shadow: 0.5,
      cta: "gradient",
      backdrop: { kind: "aurora", strength: 0.9, grain: 0.1 },
      motion: "lively",
      nav: "side",
      player: "floating",
    },
  },
  {
    id: "mainstage",
    name: "Mainstage",
    blurb: "Festival poster: coral and amber on black.",
    art: "rings",
    recipe: {
      accent: { h: 25, c: 0.21, dark: 0.72, light: 0.55 },
      accent2Hue: 75,
      neutral: { h: 30, c: 0.008 },
      background: { dark: 0.1, light: 0.99 },
      contrast: 1.05,
    },
    style: {
      fonts: { display: FONT.righteous, body: FONT.poppins, mono: FONT.spaceMono },
      heading: { weight: 400, tracking: 0, caps: false },
      lineHeight: 1.55,
      radius: 1,
      border: 1,
      spacing: 1.04,
      buttons: "pill",
      surface: "raised",
      shadow: 0.7,
      cta: "gradient",
      backdrop: { kind: "glow", strength: 0.6, grain: 0.1 },
      motion: "lively",
      nav: "top",
      player: "floating",
    },
  },
];

export const DEFAULT_LOOK: Look = WAVESMITH;

export function lookById(id: unknown): Look {
  return LOOKS.find((look) => look.id === id) ?? DEFAULT_LOOK;
}
