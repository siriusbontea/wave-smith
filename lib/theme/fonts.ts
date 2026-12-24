/**
 * lib/theme/fonts.ts — font loaders for every face in fonts-meta.ts.
 *
 * The font files come from the @fontsource packages (installed with the app's
 * other dependencies, each carrying its own licence) and are served by the app
 * itself. Nothing is fetched from a font service — not while building, not
 * while running — so installing and using Wavesmith never depends on one.
 *
 * next/font requires each loader to be a module-scope call with literal
 * options, hence the repetition. Only Geist (the default body face) is
 * preloaded; the rest are declared with preload:false, so the browser
 * downloads a face only when a look actually uses it. Latin subset only.
 *
 * Import this module from app/layout.tsx ONLY (it emits @font-face CSS).
 */
import localFont from "next/font/local";

const geist = localFont({
  src: "../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-geist",
  display: "swap",
});
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-inter",
  display: "swap",
  preload: false,
});
const manrope = localFont({
  src: "../../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--f-manrope",
  display: "swap",
  preload: false,
});
const outfit = localFont({
  src: "../../node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-outfit",
  display: "swap",
  preload: false,
});
const sora = localFont({
  src: "../../node_modules/@fontsource-variable/sora/files/sora-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--f-sora",
  display: "swap",
  preload: false,
});
const dmSans = localFont({
  src: "../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
  weight: "100 1000",
  variable: "--f-dm-sans",
  display: "swap",
  preload: false,
});
const poppins = localFont({
  src: [
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../../node_modules/@fontsource/poppins/files/poppins-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--f-poppins",
  display: "swap",
  preload: false,
});
const spaceGrotesk = localFont({
  src: "../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
  weight: "300 700",
  variable: "--f-space-grotesk",
  display: "swap",
  preload: false,
});
const bricolage = localFont({
  src: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--f-bricolage",
  display: "swap",
  preload: false,
});
const syne = localFont({
  src: "../../node_modules/@fontsource-variable/syne/files/syne-latin-wght-normal.woff2",
  weight: "400 800",
  variable: "--f-syne",
  display: "swap",
  preload: false,
});
const unbounded = localFont({
  src: "../../node_modules/@fontsource-variable/unbounded/files/unbounded-latin-wght-normal.woff2",
  weight: "200 900",
  variable: "--f-unbounded",
  display: "swap",
  preload: false,
});
const righteous = localFont({
  src: [
    { path: "../../node_modules/@fontsource/righteous/files/righteous-latin-400-normal.woff2", weight: "400", style: "normal" },
  ],
  variable: "--f-righteous",
  display: "swap",
  preload: false,
});
const syncopate = localFont({
  src: [
    { path: "../../node_modules/@fontsource/syncopate/files/syncopate-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/syncopate/files/syncopate-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--f-syncopate",
  display: "swap",
  preload: false,
});
const fraunces = localFont({
  src: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-fraunces",
  display: "swap",
  preload: false,
});
const playfair = localFont({
  src: "../../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2",
  weight: "400 900",
  variable: "--f-playfair",
  display: "swap",
  preload: false,
});
const instrumentSerif = localFont({
  src: [
    { path: "../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
  ],
  variable: "--f-instrument-serif",
  display: "swap",
  preload: false,
});
const abril = localFont({
  src: [
    { path: "../../node_modules/@fontsource/abril-fatface/files/abril-fatface-latin-400-normal.woff2", weight: "400", style: "normal" },
  ],
  variable: "--f-abril",
  display: "swap",
  preload: false,
});
const geistMono = localFont({
  src: "../../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-geist-mono",
  display: "swap",
  preload: false,
});
const jetbrainsMono = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--f-jetbrains-mono",
  display: "swap",
  preload: false,
});
const spaceMono = localFont({
  src: [
    { path: "../../node_modules/@fontsource/space-mono/files/space-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--f-space-mono",
  display: "swap",
  preload: false,
});
const plexMono = localFont({
  src: [
    { path: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--f-plex-mono",
  display: "swap",
  preload: false,
});

/** Space-separated class list that defines every --f-* variable on <html>. */
export const fontVariableClasses = [
  geist,
  inter,
  manrope,
  outfit,
  sora,
  dmSans,
  poppins,
  spaceGrotesk,
  bricolage,
  syne,
  unbounded,
  righteous,
  syncopate,
  fraunces,
  playfair,
  instrumentSerif,
  abril,
  geistMono,
  jetbrainsMono,
  spaceMono,
  plexMono,
]
  .map((f) => f.variable)
  .join(" ");
