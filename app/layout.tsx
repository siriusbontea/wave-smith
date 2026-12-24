/**
 * Root layout — the app shell.
 *
 * Look system (lib/theme): the server renders the default look's design
 * tokens into <style id="ws-look"> and its variant flags onto <html> as
 * data-ws-* attributes, so the page is fully styled without JavaScript. An
 * inline boot script then swaps in the look stored in this browser (if any)
 * BEFORE first paint, and <LookRuntime> keeps it live afterwards. That script
 * rewrites the style tag and the <html> attributes, which is why both carry
 * suppressHydrationWarning (next-themes does the same for the theme class).
 *
 * Fonts are fetched at build time by next/font and self-hosted from .next
 * afterward — no runtime font requests, which keeps the local-first promise.
 *
 * Shell markup is the same for every look; app/look.css arranges .ws-nav as
 * a top bar or a sidebar from the data-ws-nav attribute.
 */
import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import "./look.css";
import { BrandMark } from "@/components/brand-mark";
import { KeyboardPlayer } from "@/components/keyboard-player";
import { MiniPlayer } from "@/components/mini-player";
import { NavLinks } from "@/components/nav-links";
import { OnboardingTour } from "@/components/onboarding-tour";
import { Providers } from "@/components/providers";
import { StatusBanner } from "@/components/status-banner";
import { LookRuntime } from "@/components/theme/look-runtime";
import { BOOT_SCRIPT, buildLook, STYLE_ELEMENT_ID } from "@/lib/theme/css";
import { fontVariableClasses } from "@/lib/theme/fonts";
import { CLASSIC } from "@/lib/theme/look";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Wavesmith",
  description:
    "Local-first AI music studio — describe a song, get full tracks with vocals. 100% on your machine.",
};

const defaultLook = buildLook(CLASSIC);
const defaultAttrs = Object.fromEntries(
  Object.entries(defaultLook.attrs).map(([key, value]) => [`data-ws-${key}`, value]),
);

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("h-full antialiased", "font-sans", fontVariableClasses)}
      {...defaultAttrs}
    >
      <head>
        <style
          id={STYLE_ELEMENT_ID}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: defaultLook.css }}
        />
        <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-background text-foreground">
        <Providers>
          <div className="ws-backdrop" aria-hidden="true" />
          <div className="ws-app">
            <div className="ws-banner">
              <StatusBanner />
            </div>
            <header className="ws-nav">
              <Link href="/" className="ws-brand">
                <BrandMark className="ws-brand-mark" />
                <span className="ws-brand-name">Wavesmith</span>
              </Link>
              <NavLinks />
            </header>
            <div className="ws-main">{children}</div>
            <MiniPlayer />
          </div>
          <div className="ws-grain" aria-hidden="true" />
          <KeyboardPlayer />
          <OnboardingTour />
          <LookRuntime />
        </Providers>
      </body>
    </html>
  );
}
