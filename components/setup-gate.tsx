/**
 * components/setup-gate.tsx — the first-run screen.
 * Shown while setup is running, and when it failed or stopped, with a plain next step.
 * With a hosted music engine the studio stays open: it does not need the models.
 * Settings is never covered, so that choice can be made and undone at any time.
 * Nor is the Guide, which explains what to do when setup fails.
 * A finished setup shows the studio. This gate also hides the engine-offline banner.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { fetchHealth, hostedEngine } from "@/lib/client/api";
import { formatEta, setupBlocksStudio, setupNextStep, type SetupView } from "@/lib/setup/progress";

async function fetchSetup(signal: AbortSignal): Promise<SetupView> {
  const res = await fetch("/api/setup", { cache: "no-store", signal });
  if (!res.ok) throw new Error("setup");
  return res.json() as Promise<SetupView>;
}

/** The same key and answer as the Settings page. */
async function fetchClient(): Promise<{ client?: string }> {
  const res = await fetch("/api/settings", { cache: "no-store" });
  if (!res.ok) throw new Error("settings");
  return res.json() as Promise<{ client?: string }>;
}

export function useSetupStatus() {
  return useQuery({
    queryKey: ["setup"],
    queryFn: ({ signal }) => fetchSetup(signal),
    refetchInterval: (query) => (query.state.data && setupBlocksStudio(query.state.data) ? 2000 : 10000),
    retry: false,
  });
}

/** The setup that new songs are waiting for, or null when nothing waits for it. */
export function useBlockingSetup(): SetupView | null {
  const { data } = useSetupStatus();
  const blocked = data != null && setupBlocksStudio(data);
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    enabled: blocked,
  });
  return blocked && !hostedEngine(health) ? data : null;
}

export function SetupGate({ children }: { children: ReactNode }) {
  const setup = useBlockingSetup();
  const pathname = usePathname();
  const open = pathname.startsWith("/settings") || pathname.startsWith("/guide");
  if (setup && !open) return <SetupScreen status={setup} />;
  return children;
}

function SetupScreen({ status }: { status: SetupView }) {
  // A paired phone may not change the engine, so it is not told to.
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: fetchClient });
  const next = setupNextStep(status);
  const eta = formatEta(status.etaSeconds);
  const percent = status.percent;
  return (
    <main
      data-testid="setup-screen"
      className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 px-6 py-16"
    >
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Setup</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">
          {next ? "Setup did not finish" : "Setting up Wavesmith"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{status.message}</p>
      </div>
      {next ? (
        <p className="text-sm" data-testid="setup-next" role="status">
          {next}
        </p>
      ) : (
        <>
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            {percent == null ? (
              <div className="h-full w-1/3 animate-pulse rounded-full bg-foreground/70" />
            ) : (
              <div className="h-full rounded-full bg-foreground/80" style={{ width: `${percent}%` }} />
            )}
          </div>
          <p className="text-sm" role="status">
            {percent == null ? "Working…" : `${percent}%`}
            {eta ? <span className="text-muted-foreground"> · {eta}</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">
            Leave this window open. The download continues on the computer, and this page updates on its own.
          </p>
        </>
      )}
      {settings?.client === "mac" ? (
        <p className="text-sm text-muted-foreground" data-testid="setup-hosted">
          If you already pay for ElevenLabs Music or Google Lyria, Wavesmith can make songs with your account there
          instead (experimental).{" "}
          {status.running ? "You can choose it now, and forge after setup has finished. " : null}
          <Link href="/settings" className="text-foreground underline underline-offset-2">
            Choose a music engine in Settings
          </Link>
        </p>
      ) : null}
      {settings?.client === "mac" ? (
        <p className="text-sm text-muted-foreground">
          <Link
            href="/settings#this-computer"
            className="text-foreground underline underline-offset-2"
            data-testid="setup-this-computer"
          >
            See what this computer can run
          </Link>
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        <Link
          href={next ? "/guide#installer" : "/guide"}
          className="text-foreground underline underline-offset-2"
          data-testid="setup-guide"
        >
          {next ? "How to run the installer again" : "Read the Guide"}
        </Link>
      </p>
    </main>
  );
}
