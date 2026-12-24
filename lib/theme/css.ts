/**
 * lib/theme/css.ts — turns a Look into what the browser needs.
 *
 * Output of buildLook():
 *   css    — a stylesheet that redefines the design tokens (the shadcn colour
 *            variables, radius, spacing unit, fonts, …) for light and dark.
 *            It is injected as <style id="ws-look"> and wins over the static
 *            defaults in app/globals.css by specificity (html:root / html.dark).
 *   attrs  — data-ws-* attributes for <html>; app/look.css keys the structural
 *            variants off them (surface style, backdrop, nav placement, …).
 *   palette — the numeric colours, so the lab can show contrast read-outs.
 *
 * Data flow: Look (lib/theme/look.ts) → buildLook() → store applies css+attrs
 * to the document and caches them in localStorage → an inline boot script
 * re-applies the cached copy before first paint (no flash on reload).
 *
 * Pure and deterministic: same Look in, same strings out (unit-tested).
 */
import { contrastRatio, type Oklch, oklchCss } from "./color";
import { fontStack } from "./fonts-meta";
import type { Look } from "./look";

export interface Palette {
  background: Oklch;
  foreground: Oklch;
  card: Oklch;
  popover: Oklch;
  muted: Oklch;
  mutedForeground: Oklch;
  border: Oklch;
  input: Oklch;
  primary: Oklch;
  primaryForeground: Oklch;
  accent2: Oklch;
  destructive: Oklch;
}

export interface BuiltLook {
  css: string;
  attrs: Record<string, string>;
  palette: { dark: Palette; light: Palette };
}

export function buildPalette(look: Look, mode: "dark" | "light"): Palette {
  const { color } = look;
  const grey = (l: number, chromaScale = 1, a?: number): Oklch => ({
    l: Math.min(1, Math.max(0, l)),
    c: color.neutralChroma * chromaScale,
    h: color.neutralHue,
    ...(a !== undefined ? { a } : {}),
  });
  // Button labels sit on the accent. Rather than flip at a fixed lightness
  // (yellows and blues of equal lightness differ a lot in luminance), measure
  // both candidates and keep whichever reads better.
  const onAccent = (accent: Oklch): Oklch => {
    const ink = grey(0.17, 0.6);
    const white: Oklch = { l: 0.985, c: 0, h: 0 };
    return contrastRatio(ink, accent) >= contrastRatio(white, accent) ? ink : white;
  };
  const k = color.contrast;

  if (mode === "dark") {
    const bg = color.depth;
    const accentL = color.accentLightDark;
    const primary: Oklch = { l: accentL, c: color.accentChroma, h: color.accentHue };
    return {
      background: grey(bg),
      foreground: grey(0.985, 0.3),
      card: grey(bg + 0.06),
      popover: grey(bg + 0.07),
      muted: grey(bg + 0.125),
      mutedForeground: grey(0.71 + (k - 1) * 0.4, 0.8),
      // Borders are translucent white so they read on any surface level.
      border: grey(1, 0.5, Math.min(0.4, 0.1 * k)),
      input: grey(1, 0.5, Math.min(0.5, 0.15 * k)),
      primary,
      primaryForeground: onAccent(primary),
      accent2: { l: accentL, c: color.accentChroma, h: color.accent2Hue },
      destructive: { l: 0.704, c: 0.191, h: 22.216 },
    };
  }

  const bg = color.paper;
  const accentL = color.accentLightLight;
  const primary: Oklch = { l: accentL, c: color.accentChroma, h: color.accentHue };
  return {
    background: grey(bg),
    foreground: grey(0.17, 0.8),
    card: grey(bg + 0.015),
    popover: grey(bg + 0.015),
    muted: grey(bg - 0.035),
    mutedForeground: grey(0.52 - (k - 1) * 0.4, 0.9),
    border: grey(bg - 0.078 * k),
    input: grey(bg - 0.078 * k),
    primary,
    primaryForeground: onAccent(primary),
    accent2: { l: accentL, c: color.accentChroma, h: color.accent2Hue },
    destructive: { l: 0.577, c: 0.245, h: 27.325 },
  };
}

function colorVars(p: Palette): string[] {
  const c = oklchCss;
  return [
    `--background:${c(p.background)}`,
    `--foreground:${c(p.foreground)}`,
    `--card:${c(p.card)}`,
    `--card-foreground:${c(p.foreground)}`,
    `--popover:${c(p.popover)}`,
    `--popover-foreground:${c(p.foreground)}`,
    `--primary:${c(p.primary)}`,
    `--primary-foreground:${c(p.primaryForeground)}`,
    `--secondary:${c(p.muted)}`,
    `--secondary-foreground:${c(p.foreground)}`,
    `--muted:${c(p.muted)}`,
    `--muted-foreground:${c(p.mutedForeground)}`,
    `--accent:${c(p.muted)}`,
    `--accent-foreground:${c(p.foreground)}`,
    `--destructive:${c(p.destructive)}`,
    `--border:${c(p.border)}`,
    `--input:${c(p.input)}`,
    `--ring:${c(p.primary)}`,
    `--sidebar:${c(p.card)}`,
    `--sidebar-foreground:${c(p.foreground)}`,
    `--sidebar-primary:${c(p.primary)}`,
    `--sidebar-primary-foreground:${c(p.primaryForeground)}`,
    `--sidebar-accent:${c(p.muted)}`,
    `--sidebar-accent-foreground:${c(p.foreground)}`,
    `--sidebar-border:${c(p.border)}`,
    `--sidebar-ring:${c(p.primary)}`,
    `--ws-accent-2:${c(p.accent2)}`,
  ];
}

const trim = (n: number, places = 4): string => String(Math.round(n * 10 ** places) / 10 ** places);

export function buildLook(look: Look): BuiltLook {
  const dark = buildPalette(look, "dark");
  const light = buildPalette(look, "light");

  const shared = [
    `--radius:${trim(look.shape.radius)}rem`,
    // Tailwind v4 derives every spacing utility from --spacing, so one
    // multiplier makes the whole interface more compact or more roomy.
    `--spacing:${trim(0.25 * look.density)}rem`,
    `--ws-scale:${trim(look.type.scale)}`,
    `--ws-font-display:${fontStack(look.type.display)}`,
    `--ws-font-body:${fontStack(look.type.body)}`,
    `--ws-font-mono:${fontStack(look.type.mono)}`,
    `--ws-heading-weight:${Math.round(look.type.headingWeight)}`,
    `--ws-heading-tracking:${trim(look.type.headingTracking)}em`,
    `--ws-heading-case:${look.type.headingCase}`,
    `--ws-leading:${trim(look.type.leading)}`,
    `--ws-border:${trim(look.shape.border)}px`,
    `--ws-shadow:${trim(look.surface.shadow)}`,
    `--ws-backdrop:${trim(look.backdrop.strength)}`,
    `--ws-grain:${trim(look.backdrop.grain)}`,
  ];

  const css =
    `html:root{${[...colorVars(light), ...shared].join(";")}}` +
    `html.dark{${colorVars(dark).join(";")}}`;

  return {
    css,
    attrs: {
      surface: look.surface.style,
      cta: look.cta,
      buttons: look.shape.buttons,
      backdrop: look.backdrop.kind,
      motion: look.motion,
      nav: look.layout.nav,
      width: look.layout.width,
      player: look.layout.player,
    },
    palette: { dark, light },
  };
}

/** localStorage keys shared by the store and the pre-paint boot script. */
export const STORAGE = {
  look: "ws-look",
  built: "ws-look-built",
  saved: "ws-look-saved",
  lab: "ws-lab",
} as const;

export const STYLE_ELEMENT_ID = "ws-look";

/**
 * Inline script for <head>: re-applies the cached css + attributes before
 * first paint so a customised look never flashes the default on reload.
 * Kept dependency-free and defensive — it must never throw.
 */
export const BOOT_SCRIPT =
  `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE.built)})||"null");` +
  `if(!p||typeof p.css!=="string")return;` +
  `var s=document.getElementById(${JSON.stringify(STYLE_ELEMENT_ID)});if(s)s.textContent=p.css;` +
  `var h=document.documentElement;for(var k in p.attrs||{})h.setAttribute("data-ws-"+k,p.attrs[k]);` +
  `}catch(e){}})();`;
