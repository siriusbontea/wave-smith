/**
 * lib/theme/color.ts — the colour maths behind the looks.
 *
 * Looks are written in OKLCH and browsers draw that natively. The app needs its
 * own maths to measure contrast, so a colour somebody picks can be corrected
 * before it makes words hard to read, and to read and write the #rrggbb values
 * a colour picker uses.
 *
 * Conversion follows Björn Ottosson's OKLab reference
 * (https://bottosson.github.io/posts/oklab/). Contrast follows WCAG 2.2
 * (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio). A colour outside sRGB is
 * clipped per channel.
 */

/** Lightness 0–1, chroma 0–~0.37, hue in degrees, optional alpha 0–1. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
  a?: number;
}

export type Rgb = [number, number, number];

const clip = (v: number) => Math.min(1, Math.max(0, v));
const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** "oklch(0.7 0.2 293)" or "oklch(1 0 0 / 0.1)". */
export function oklchCss({ l, c, h, a }: Oklch): string {
  const base = `${round(l, 4)} ${round(c, 4)} ${round(h, 2)}`;
  return a !== undefined && a < 1 ? `oklch(${base} / ${round(a, 3)})` : `oklch(${base})`;
}

/** OKLCH to sRGB as the screen gets it: gamma encoded, 0–1. Alpha is ignored. */
export function toRgb({ l, c, h }: Oklch): Rgb {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    encode(clip(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S)),
    encode(clip(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S)),
    encode(clip(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)),
  ];
}

export function isHex(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

export function toHex(color: Oklch): string {
  return `#${toRgb(color)
    .map((v) => Math.round(v * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function fromHex(hex: string): Oklch {
  const [r, g, b] = [1, 3, 5].map((i) => decode(parseInt(hex.slice(i, i + 2), 16) / 255)) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  return {
    l: clip(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
    c: c < 0.0005 ? 0 : c,
    h: c < 0.0005 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
}

/** A see-through colour laid over a solid one, mixed the way browsers do it. */
export function over(top: Oklch, alpha: number, bottom: Oklch | Rgb): Rgb {
  const t = toRgb(top);
  const b = Array.isArray(bottom) ? bottom : toRgb(bottom);
  return [0, 1, 2].map((i) => t[i]! * alpha + b[i]! * (1 - alpha)) as Rgb;
}

/** WCAG relative luminance (0 is black, 1 is white). */
export function luminance(color: Oklch | Rgb): number {
  const [r, g, b] = (Array.isArray(color) ? color : toRgb(color)).map(decode) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1–21. */
export function contrastRatio(a: Oklch | Rgb, b: Oklch | Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The colour halfway along (t) between two, mixed in OKLab like a CSS gradient. */
export function mix(a: Oklch, b: Oklch, t: number): Oklch {
  const xy = ({ c, h }: Oklch) => [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const x = ax + (bx - ax) * t;
  const y = ay + (by - ay) * t;
  return { l: a.l + (b.l - a.l) * t, c: Math.hypot(x, y), h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}

/** The HSL hue (0–359) of a colour. Cover art is drawn in HSL. */
export function hslHue(color: Oklch): number {
  const [r, g, b] = toRgb(color);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const sector = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(sector * 60) % 360;
}
