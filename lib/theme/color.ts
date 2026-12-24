/**
 * lib/theme/color.ts — small OKLCH helpers for the look system.
 *
 * The look is authored in OKLCH; browsers render it natively. We only need
 * our own maths for one thing: the lab's contrast read-out, which tells us
 * whether a colour combination is still readable while sliders are moving.
 *
 * Conversion follows Björn Ottosson's OKLab reference implementation
 * (https://bottosson.github.io/posts/oklab/); contrast follows the WCAG 2.x
 * relative-luminance definition (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio).
 * Out-of-gamut colours are clipped per channel, so the ratio is an estimate
 * for very saturated accents — good enough for a pass/fail hint.
 */

/** Lightness 0–1, chroma 0–~0.37, hue in degrees, optional alpha 0–1. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
  a?: number;
}

const round = (n: number, places = 4): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

/** CSS serialisation, e.g. "oklch(0.7 0.2 293)" or "oklch(1 0 0 / 0.1)". */
export function oklchCss(color: Oklch): string {
  const base = `${round(color.l)} ${round(color.c)} ${round(color.h, 2)}`;
  return color.a !== undefined && color.a < 1 ? `oklch(${base} / ${round(color.a, 3)})` : `oklch(${base})`;
}

/** OKLCH → linear-light sRGB, each channel clipped to 0–1. */
export function oklchToLinearSrgb(color: Oklch): [number, number, number] {
  const hr = (color.h * Math.PI) / 180;
  const a = color.c * Math.cos(hr);
  const b = color.c * Math.sin(hr);

  const l_ = color.l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = color.l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = color.l - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;

  const clip = (v: number) => Math.min(1, Math.max(0, v));
  return [
    clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function luminance(color: Oklch): number {
  const [r, g, b] = oklchToLinearSrgb(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two opaque colours, 1–21. */
export function contrastRatio(a: Oklch, b: Oklch): number {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Composite a translucent colour over an opaque one (in linear sRGB) and
 *  return its luminance — used for borders defined as "white at 10%". */
export function luminanceOver(top: Oklch, bottom: Oklch): number {
  const alpha = top.a ?? 1;
  const [tr, tg, tb] = oklchToLinearSrgb(top);
  const [br, bg, bb] = oklchToLinearSrgb(bottom);
  const mix = (t: number, u: number) => t * alpha + u * (1 - alpha);
  return 0.2126 * mix(tr, br) + 0.7152 * mix(tg, bg) + 0.0722 * mix(tb, bb);
}
