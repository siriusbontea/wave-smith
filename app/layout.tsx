/**
 * Root layout — the light/dark class on <html> is owned by next-themes
 * (Providers). The look is owned by lib/theme: the rules for all looks are in
 * the stylesheet (lib/theme/looks.css), and the server always sends an empty
 * <style id="ws-look">. The script after it applies this browser's choice before
 * the first paint. Both change <html> before React arrives, which is what
 * suppressHydrationWarning is for.
 * Fonts are files installed with the app (lib/theme/fonts.ts). Nothing is
 * fetched from a font service, by the build or by the page.
 */
import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./look.css";
import "@/lib/theme/looks.css";
import { BOOT_SCRIPT, STYLE_ID } from "@/lib/theme/css";
import { geist } from "@/lib/theme/fonts";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Wavesmith",
  description:
    "Local-first AI music studio — describe a song, get full tracks with vocals. 100% on your machine.",
  applicationName: "Wavesmith",
  appleWebApp: {
    capable: true,
    title: "Wavesmith",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1c1917",
};

import { Providers } from "@/components/providers";
import { SetupGate } from "@/components/setup-gate";
import { StatusBanner } from "@/components/status-banner";
import { MiniPlayer } from "@/components/mini-player";
import { KeyboardPlayer } from "@/components/keyboard-player";
import { OnboardingTour } from "@/components/onboarding-tour";
import { PageFrame, StudioNav } from "@/components/studio-nav";
import { LookRuntime } from "@/components/theme/look-runtime";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("h-full antialiased", "font-sans", geist.variable)}
    >
      <head>
        <style id={STYLE_ID} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <div className="ws-backdrop" aria-hidden="true">
          <div className="ws-backdrop-art" />
          <div className="ws-backdrop-grain" />
        </div>
        <LookRuntime />
        <Providers>
          <SetupGate>
            <StatusBanner />
            <StudioNav />
            <PageFrame>{children}</PageFrame>
            <MiniPlayer />
            <KeyboardPlayer />
            <OnboardingTour />
          </SetupGate>
        </Providers>
      </body>
    </html>
  );
}
