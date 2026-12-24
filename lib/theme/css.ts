/**
 * lib/theme/css.ts — looks as CSS text and <html> attributes.
 *
 * Two parts:
 *   looksCss() every look, keyed by data-ws-look. It is written to looks.css,
 *              which is part of the app's cached stylesheet. A test keeps the
 *              file equal to this; after changing a look, rewrite it with
 *              pnpm vitest run tests/look.test.ts -u
 *              It matches nothing until a look is chosen, because the app's own
 *              look sets no attribute.
 *   pickedCss  the colours of a mode in which somebody picked one. It goes into
 *              <style id="ws-look">, which the server sends empty.
 *
 * Data flow: Settings → store.ts → page, and { id, picks, built } in this
 * browser. BOOT_SCRIPT repeats that before the first paint. It trusts nothing it
 * reads: the id has to be a known look, and `built` can only hold numbers, which
 * it writes into fixed variable names itself. So stored text never becomes CSS,
 * and cannot make the page ask another computer for anything.
 */
import { type Oklch, oklchCss } from "./color";
import { DEFAULT_LOOK, type Look, LOOKS, type Mode, MODES, TOKENS } from "./look";
import { BACKDROP_PEAK, buildPalette, type Palette, type Picks } from "./palette";

export type ModePicks = Partial<Record<Mode, Picks>>;
/** One row per COLOR_VARS entry: lightness, chroma, hue, opacity. Then the
 *  backdrop strength on its own. */
export type BuiltMode = number[][];
export type Built = Partial<Record<Mode, BuiltMode>>;

const COLOR_VARS = [...TOKENS, "ws-accent-2", "ws-accent-hover"];

/** .dark is on <html> in dark mode. Each block names its own mode, so a colour
 *  picked for one never shows in the other. */
const MODE_SELECTOR: Record<Mode, string> = { dark: "html.dark", light: "html:not(.dark)" };

const round = (n: number, places = 4) => Math.round(n * 10 ** places) / 10 ** places;

function numbers(palette: Palette): BuiltMode {
  const row = ({ l, c, h, a = 1 }: Oklch) => [round(l), round(c), round(h, 2), round(a, 3)];
  return [
    ...TOKENS.map((token) => row(palette.colors[token])),
    row(palette.accent2),
    row(palette.accentHover),
    [round(palette.backdrop)],
  ];
}

function declarations(rows: BuiltMode): string {
  const colors = COLOR_VARS.map((name, i) => {
    const [l, c, h, a] = rows[i] as [number, number, number, number];
    return `--${name}:${oklchCss({ l, c, h, a })};`;
  });
  return `${colors.join("")}--ws-backdrop:${rows[COLOR_VARS.length]![0]}`;
}

export function hasPicks(picks: Picks | undefined): boolean {
  return Boolean(picks?.accent || picks?.background);
}

/** The numbers for each mode that has a picked colour. */
export function buildPicked(look: Look, picks: ModePicks = {}): Built {
  const built: Built = {};
  for (const mode of MODES) {
    if (hasPicks(picks[mode])) built[mode] = numbers(buildPalette(look, mode, picks[mode]));
  }
  return built;
}

/** :root twice makes this more specific than looks.css, whichever loads last. */
export function pickedCss(built: Built): string {
  return MODES.map((mode) => {
    const rows = built[mode];
    return rows ? `${MODE_SELECTOR[mode]}:root:root{${declarations(rows)}}` : "";
  }).join("");
}

/** Attributes on <html>, without the data-ws- prefix. */
export function lookAttrs(look: Look, picked = false): Record<string, string> {
  const { style } = look;
  if (!style) return picked ? { colors: "on" } : {};
  return {
    colors: "on",
    look: look.id,
    surface: style.surface,
    cta: style.cta,
    buttons: style.buttons,
    backdrop: style.backdrop.kind,
    motion: style.motion,
    nav: style.nav,
    player: style.player,
  };
}

function lookCss(look: Look): string {
  const { style } = look;
  if (!style) return "";
  const mine = `[data-ws-look="${look.id}"]`;
  const tint = BACKDROP_PEAK[style.backdrop.kind];
  const shared = [
    `--radius:${style.radius}rem`,
    `--spacing:${round(0.25 * style.spacing)}rem`,
    `--ws-font-display:${style.fonts.display}`,
    `--ws-font-body:${style.fonts.body}`,
    `--ws-font-mono:${style.fonts.mono}`,
    `--ws-heading-weight:${style.heading.weight}`,
    `--ws-heading-tracking:${style.heading.tracking}em`,
    `--ws-heading-case:${style.heading.caps ? "uppercase" : "none"}`,
    `--ws-line-height:${style.lineHeight}`,
    `--ws-border:${style.border}px`,
    `--ws-shadow:${style.shadow}`,
    `--ws-grain:${style.backdrop.grain}`,
    `--ws-tint-1:${round(tint.accent * 100)}%`,
    `--ws-tint-2:${round(tint.accent2 * 100)}%`,
  ];
  const colors = MODES.map(
    (mode) => `${MODE_SELECTOR[mode]}${mine}{${declarations(numbers(buildPalette(look, mode)))}}\n`,
  );
  return `${colors.join("")}html${mine}{${shared.join(";")}}\n`;
}

/** The text of looks.css. */
export function looksCss(): string {
  return `/* Made from lib/theme/look.ts by looksCss() in css.ts. Do not edit by hand. */\n${LOOKS.map(lookCss).join("")}`;
}

/** localStorage key, shared by the store and the boot script. */
export const STORAGE_KEY = "ws-look";
export const STYLE_ID = "ws-look";

const KNOWN = Object.fromEntries(LOOKS.filter((l) => l !== DEFAULT_LOOK).map((l) => [l.id, lookAttrs(l)]));

/** Runs in <head> before the first paint. It must never throw. A test holds it
 *  to the same output as pickedCss() and lookAttrs(). */
export const BOOT_SCRIPT = `(function(){try{
var s=JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})||"null");if(!s)return;
var K=${JSON.stringify(KNOWN)},V=${JSON.stringify(COLOR_VARS)},S=${JSON.stringify(MODE_SELECTOR)},css="",a={},k;
if(typeof s.id==="string"&&Object.prototype.hasOwnProperty.call(K,s.id))a=K[s.id];
function ok(n,max){return typeof n==="number"&&n>=0&&n<=max}
for(k in S){var r=s.built&&s.built[k];if(!Array.isArray(r)||r.length!==V.length+1||!ok(r[V.length][0],1))continue;
var d="",good=true;
for(var i=0;i<V.length;i++){var c=r[i];if(!ok(c[0],1)||!ok(c[1],1)||!ok(c[2],360)||!ok(c[3],1)){good=false;break}
d+="--"+V[i]+":oklch("+c[0]+" "+c[1]+" "+c[2]+(c[3]<1?" / "+c[3]:"")+");"}
if(good)css+=S[k]+":root:root{"+d+"--ws-backdrop:"+r[V.length][0]+"}"}
document.getElementById(${JSON.stringify(STYLE_ID)}).textContent=css;
if(css)document.documentElement.setAttribute("data-ws-colors","on");
for(k in a)document.documentElement.setAttribute("data-ws-"+k,a[k]);
}catch(e){}})();`;
