/**
 * components/onboarding-tour.tsx — the first-launch welcome (spec §9.5).
 *
 * One card, shown once: it offers the setup screen (which looks at the
 * computer and suggests models) or lets the person dive straight in. Either
 * way the choice is remembered in settings.onboarding_complete. The setup
 * screen itself carries the "how it works" tips, so there is no separate
 * click-through tour to sit through.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

interface SettingsView {
  settings: Record<string, string>;
}

async function fetchSettings(): Promise<SettingsView> {
  const res = await fetch("/api/settings", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load settings");
  return res.json() as Promise<SettingsView>;
}

async function completeOnboarding(): Promise<void> {
  await fetch("/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ onboardingComplete: true }),
  });
}

export function OnboardingTour() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["settings"], queryFn: fetchSettings });
  const [dismissed, setDismissed] = useState(false);

  const skip = useMutation({
    mutationFn: completeOnboarding,
    onSuccess: () => {
      setDismissed(true);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });

  // The setup screen is the welcome's destination — never cover it.
  if (dismissed || !data || data.settings.onboarding_complete === "1" || pathname.startsWith("/setup")) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
      data-testid="onboarding-tour"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
    >
      <Card className="w-full max-w-md p-6 shadow-xl">
        <BrandMark className="size-9" />
        <h2 id="welcome-title" className="mt-3 text-xl font-semibold">
          Welcome to Wavesmith
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Describe a song and Wavesmith makes it — vocals and all — right here on your computer. Nothing is
          uploaded, and there is no account.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          A quick setup checks your computer and suggests settings that suit it. It takes a minute or two.
        </p>
        <div className="mt-6 flex flex-wrap justify-between gap-2">
          <Button variant="ghost" data-testid="tour-skip" onClick={() => skip.mutate()} disabled={skip.isPending}>
            Skip for now
          </Button>
          <Button data-testid="tour-setup" onClick={() => router.push("/setup")}>
            Set up Wavesmith
          </Button>
        </div>
      </Card>
    </div>
  );
}
