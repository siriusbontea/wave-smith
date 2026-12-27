/**
 * lib/theme/palette.ts — the colours of a look in one mode, checked for contrast.
 *
 * Data flow: Look + the colours somebody picked → buildPalette() → css.ts, the
 * Settings previews and cover art. A picked colour is a wish, not an order: hue
 * is kept, and lightness moves only as far as it must for words to stay
 * readable. `fixed` names what moved, so Settings can say so.
 *
 * Limits are WCAG 2.2: 4.5:1 for text (1.4.3), 3:1 for the accent against what
 * is behind it (1.4.11). The app's own look with nothing picked is returned
 * exactly as written in look.ts.
 */
import { contrastRatio, fromHex, hslHue, mix, type Oklch, over, type Rgb } from "./color";
import { type Backdrop, type Colors, type Look, type Mode, type Recipe } from "./look";

export const TEXT_MIN = 4.5;
export const ACCENT_MIN = 3;

/** Colours picked for one look in one mode, as #rrggbb. */
export interface Picks {
  accent?: string;
  background?: string;
}

export interface Palette {
  colors: Colors;
  /** Second accent: gradients, backdrops, covers. */
  accent2: Oklch;
  /** Accent under the pointer. Always further from its label than the accent. */
  accentHover: Oklch;
  /** Backdrop opacity, lowered from the look's own when text would suffer. */
  backdrop: number;
  /** Picked colours that had to be moved to stay readable. */
  fixed: { accent: boolean; background: boolean };
}

/** How see-through the accent and the second accent are at the strongest point
 *  of each backdrop. css.ts hands these to app/look.css as --ws-tint-1 and -2,
 *  so the page and the contrast check use the same numbers. */
export const BACKDROP_PEAK: Record<Backdrop, { accent: number; accent2: number }> = {
  none: { accent: 0, accent2: 0 },
  dots: { accent: 0, accent2: 0 },
  glow: { accent: 0.34, accent2: 0.24 },
  aurora: { accent: 0.42, accent2: 0.42 },
  grid: { accent: 0.3, accent2: 0.28 },
};
/** The app's own look tints the top of the page with the accent (globals.css). */
export const OWN_TINT = 0.18;
/** The engine banners are a wash of red or amber (status-banner.tsx). */
export const BANNER_WASH = 0.1;
/** Tailwind's amber-500. */
export const AMBER: Oklch = { l: 0.769, c: 0.188, h: 70.08 };
/** The Delete button is red words on a wash of the same red (app/look.css). */
export const DELETE_WASH = 0.1;

/** Colours are solved for a little more than the limit, because a screen rounds
 *  them to whole steps. */
const TEXT_GOAL = TEXT_MIN + 0.15;
const ACCENT_GOAL = ACCENT_MIN + 0.1;
/** Quiet text and red make room for at least this share of a look's backdrop.
 *  The rest is dimmed if it has to be. */
const BACKDROP_SHARE = 0.6;

/** A background can be this light in dark mode, or this dark in light mode.
 *  Past that, panels and quieter text have no room left to stand out. */
const BACKGROUND_LIMIT: Record<Mode, number> = { dark: 0.32, light: 0.86 };

/** Where along a gradient button its label is checked. */
const GRADIENT_STEPS = Array.from({ length: 20 }, (_, i) => (i + 1) / 20);
/** Room for what falls between two steps. */
const SPARE = 0.03;

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/** Move lightness (up or down) until `ok`. Ends at white or black. */
function moveUntil(color: Oklch, up: boolean, ok: (c: Oklch) => boolean): Oklch {
  let next = color;
  while (!ok(next)) {
    const l = clamp(next.l + (up ? 0.005 : -0.005));
    if (l === next.l) return { l, c: 0, h: color.h };
    next = { ...next, l };
  }
  return next;
}

function readsOn(color: Oklch, surfaces: (Oklch | Rgb)[], min: number): boolean {
  return surfaces.every((s) => contrastRatio(color, s) >= min);
}

/** The label colour for something filled with `fill`: tinted ink or white,
 *  then pure black or white, one of which always clears 4.5:1. */
export function labelOn(fill: Oklch, tint: Oklch): Oklch {
  const best = [
    { l: 0.17, c: Math.min(tint.c, 0.03), h: tint.h },
    { l: 0.985, c: 0, h: 0 },
  ].sort((a, b) => contrastRatio(b, fill) - contrastRatio(a, fill))[0]!;
  if (contrastRatio(best, fill) >= TEXT_GOAL) return best;
  const black = { l: 0, c: 0, h: 0 };
  const white = { l: 1, c: 0, h: 0 };
  return contrastRatio(black, fill) >= contrastRatio(white, fill) ? black : white;
}

function fromRecipe(recipe: Recipe, mode: Mode): Colors {
  const { neutral, contrast: k } = recipe;
  const grey = (l: number, scale = 1, a?: number): Oklch => ({
    l: clamp(l),
    c: (mode === "light" ? (neutral.cLight ?? neutral.c) : neutral.c) * scale,
    h: neutral.h,
    ...(a === undefined ? {} : { a }),
  });
  const bg = recipe.background[mode];
  const accent = { l: recipe.accent[mode], c: recipe.accent.c, h: recipe.accent.h };
  const dark = mode === "dark";
  const text = dark ? grey(0.985, 0.3) : grey(0.17, 0.8);
  const raised = dark ? grey(bg + 0.125) : grey(bg - 0.035);
  const panel = dark ? grey(bg + 0.06) : grey(bg + 0.015);
  const line = grey(bg - 0.078 * k);
  return {
    background: grey(bg),
    foreground: text,
    card: panel,
    "card-foreground": text,
    popover: dark ? grey(bg + 0.07) : panel,
    "popover-foreground": text,
    primary: accent,
    "primary-foreground": text,
    secondary: raised,
    "secondary-foreground": text,
    muted: raised,
    "muted-foreground": dark ? grey(0.71 + (k - 1) * 0.4, 0.8) : grey(0.52 - (k - 1) * 0.4, 0.9),
    accent: raised,
    "accent-foreground": text,
    destructive: dark ? { l: 0.704, c: 0.191, h: 22.216 } : { l: 0.577, c: 0.245, h: 27.325 },
    // See-through white, so a line shows on every surface.
    border: dark ? grey(1, 0.5, Math.min(0.4, 0.1 * k)) : line,
    input: dark ? grey(1, 0.5, Math.min(0.5, 0.15 * k)) : line,
    ring: accent,
  };
}

/** Move every surface and grey onto a new background, keeping their distances. */
function onBackground(colors: Colors, bg: Oklch): Colors {
  const from = colors.background;
  const next = { ...colors, background: bg };
  for (const key of ["card", "popover", "secondary", "muted", "accent", "border", "input"] as const) {
    const was = colors[key];
    next[key] =
      was.a === undefined
        ? { l: clamp(bg.l + was.l - from.l), c: bg.c * clamp(from.c ? was.c / from.c : 1, 0.5, 1.25), h: bg.h }
        : { ...was, c: Math.min(was.c, bg.c), h: bg.h };
  }
  for (const key of [
    "foreground",
    "card-foreground",
    "popover-foreground",
    "secondary-foreground",
    "accent-foreground",
    "muted-foreground",
  ] as const) {
    next[key] = { ...colors[key], c: Math.min(0.03, bg.c), h: bg.h };
  }
  return next;
}

export function buildPalette(look: Look, mode: Mode, picks: Picks = {}): Palette {
  const dark = mode === "dark";
  const own = look.style === null ? look.colors[mode] : fromRecipe(look.recipe, mode);
  const fixed = { accent: false, background: false };

  let colors: Colors = { ...own };
  if (picks.background) {
    const wish = fromHex(picks.background);
    const l = dark ? Math.min(wish.l, BACKGROUND_LIMIT.dark) : Math.max(wish.l, BACKGROUND_LIMIT.light);
    fixed.background = l !== wish.l;
    colors = onBackground(colors, { ...wish, l });
  }
  const accentWish = picks.accent ? fromHex(picks.accent) : colors.primary;
  const { background, card, popover, secondary, muted, accent } = colors;
  const surfaces = [background, card, popover, secondary, muted, accent];
  const untouched = look.style === null && !picks.accent && !picks.background;

  if (!untouched) {
    for (const key of [
      "foreground",
      "card-foreground",
      "popover-foreground",
      "secondary-foreground",
      "accent-foreground",
    ] as const) {
      colors[key] = moveUntil(colors[key], dark, (c) => readsOn(c, surfaces, TEXT_GOAL));
    }
    const primary = moveUntil(accentWish, dark, (c) => readsOn(c, [background, card, muted], ACCENT_GOAL));
    fixed.accent = primary.l !== accentWish.l;
    colors.primary = primary;
    colors.ring = primary;
    colors["primary-foreground"] = labelOn(primary, background);
  }

  const label = colors["primary-foreground"];
  const labelIsDark = label.l < colors.primary.l;
  const accent2 = moveUntil(
    { ...colors.primary, h: look.style ? look.recipe.accent2Hue : (colors.primary.h + 40) % 360 },
    labelIsDark,
    (c) => GRADIENT_STEPS.every((t) => contrastRatio(label, mix(colors.primary, c, t)) >= TEXT_MIN + SPARE),
  );

  let backdrop = look.style?.backdrop.strength ?? 0;
  if (!untouched) {
    const pageAt = (strength: number) => pageColors(look, colors, accent2, strength);
    const redOk = (red: Oklch, page: (Oklch | Rgb)[]) =>
      readsOn(red, [...page, card, over(red, DELETE_WASH, background)], TEXT_GOAL);
    const wordsOk = (words: Oklch, page: (Oklch | Rgb)[]) =>
      readsOn(words, [...surfaces, ...page, ...page.flatMap((p) => bannersOn(p, colors.destructive))], TEXT_GOAL);

    const room = pageAt(backdrop * BACKDROP_SHARE);
    colors.destructive = moveUntil(colors.destructive, dark, (c) => redOk(c, room));
    for (const key of ["foreground", "muted-foreground"] as const) {
      colors[key] = moveUntil(colors[key], dark, (c) => wordsOk(c, room));
    }
    while (backdrop > 0) {
      const page = pageAt(backdrop);
      const words = [colors.foreground, colors["muted-foreground"]];
      if (redOk(colors.destructive, page) && words.every((c) => wordsOk(c, page))) break;
      backdrop = Math.max(0, backdrop - 0.05);
    }
  }

  return {
    colors,
    accent2,
    accentHover: { ...colors.primary, l: clamp(colors.primary.l + (labelIsDark ? 0.05 : -0.05)) },
    backdrop,
    fixed,
  };
}

/** The page behind the panels: plain, and at the strongest point of each tint. */
export function pageColors(look: Look, colors: Colors, accent2: Oklch, strength: number): (Oklch | Rgb)[] {
  const { background, primary } = colors;
  if (!look.style) return [background, over(primary, OWN_TINT, background)];
  const peak = BACKDROP_PEAK[look.style.backdrop.kind];
  return [
    background,
    over(primary, peak.accent * strength, background),
    over(accent2, peak.accent2 * strength, background),
  ];
}

/** What is behind the words of the red and the amber engine banner. */
export function bannersOn(page: Oklch | Rgb, red: Oklch): Rgb[] {
  return [over(red, BANNER_WASH, page), over(AMBER, BANNER_WASH, page)];
}

/** What cover art takes from the look: two HSL hues and how colourful to be. */
export interface CoverTint {
  hue: number;
  hue2: number;
  /** 0 is grey, 1 is full colour. */
  strength: number;
}

/** Null means every song keeps its own colours, as in the app's own look. */
export function coverTint(look: Look, mode: Mode, picks: Picks = {}): CoverTint | null {
  if (look.style === null && !picks.accent) return null;
  const { colors, accent2 } = buildPalette(look, mode, picks);
  return {
    hue: hslHue(colors.primary),
    hue2: hslHue(accent2),
    strength: clamp(colors.primary.c / 0.1, 0.12, 1),
  };
}
