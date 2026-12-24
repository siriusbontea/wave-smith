/**
 * lib/theme/fonts.ts — every font the app draws with.
 *
 * The files come from the @fontsource packages installed with the other
 * dependencies, each under the SIL Open Font License, and the app serves them
 * itself. No font service is contacted, neither by a build nor by a page.
 *
 * Geist is the standard face, so its Latin file is loaded early; app/fonts.css
 * adds its other alphabets. The rest only declare themselves: a browser fetches
 * one when a look uses it.
 *
 * Import this from app/layout.tsx only.
 */
import localFont from "next/font/local";
import "@/app/fonts.css";
import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource-variable/dm-sans/index.css";
import "@fontsource-variable/fraunces/index.css";
import "@fontsource-variable/geist-mono/index.css";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "@fontsource-variable/outfit/index.css";
import "@fontsource-variable/sora/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource-variable/unbounded/index.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/righteous/400.css";
import "@fontsource/space-mono/400.css";
import "@fontsource/space-mono/700.css";

/** Sets --f-geist. app/fonts.css builds --font-sans from it. */
export const geist = localFont({
  src: "../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--f-geist",
  display: "swap",
  adjustFontFallback: false,
});
