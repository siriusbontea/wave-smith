/**
 * components/status-banner.tsx — the first-run honesty banner (spec §9.1).
 * Three states from /api/health: offline → how to start, or how to install;
 * starting → the one-time model download/warm-up message with elapsed time; ready → hidden.
 * With a hosted music engine there is nothing to start: only a missing key shows.
 * An unfinished setup is said here on Settings, the one page it does not cover.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { useBlockingSetup } from "@/components/setup-gate";
import { fetchHealth } from "@/lib/client/api";

/** This page still answers, so starting without stopping first would only say "already running" (cli/run.ts). */
const RESTART = (
  <>
    {["wavesmith stop", "wavesmith start"].map((command, i) => (
      <Fragment key={command}>
        {i ? ", then " : null}
        <code className="rounded bg-muted px-1 py-0.5">{command}</code>
      </Fragment>
    ))}
  </>
);

export function StatusBanner() {
  const { data, isError, isLoading } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
    retry: 2,
  });
  const state = data?.engine.state;
  const setup = useBlockingSetup();

  // Elapsed-time display for the indeterminate "starting" state. All clock
  // reads and state updates happen asynchronously inside the effect (render
  // purity + no sync setState in effects).
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (state !== "starting") return;
    const startedAt = Date.now();
    const update = () => setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    const t0 = setTimeout(update, 0); // async initial tick (resets any stale value)
    const t = setInterval(update, 1000);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
    };
  }, [state]);

  if (isError) {
    return (
      <div role="status" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">Couldn&apos;t reach Wavesmith.</span> Is it still running?
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">How it works</summary>
          <p className="mt-1">
            Start it with <code className="rounded bg-muted px-1 py-0.5">wavesmith start</code> and
            open <code className="rounded bg-muted px-1 py-0.5">http://127.0.0.1:3000</code>.
          </p>
        </details>
      </div>
    );
  }

  if (setup) {
    return (
      <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
        <span className="font-medium">{setup.running ? "Setup is still running." : "Setup did not finish."}</span> Songs
        cannot be made on this computer until it does.{" "}
        <Link href="/" className="underline underline-offset-2">
          Show setup
        </Link>
      </div>
    );
  }

  if (isLoading || !data || state === "ready") return null;

  if (data.musicEngine && data.musicEngine.id !== "local") {
    if (!data.musicEngine.problem) return null;
    return (
      <div role="status" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">New songs cannot be made yet.</span> {data.musicEngine.problem}
      </div>
    );
  }

  if (state === "offline" && data.engine.installed === false) {
    return (
      <div role="status" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm" data-testid="engine-missing">
        <span className="font-medium">The music engine is not running, and it is not in Wavesmith&apos;s folder.</span> New
        songs cannot be made until it is there and running. On the computer, run the Wavesmith installer again. When it has
        finished, restart Wavesmith in Terminal: {RESTART}. To check the setup, type{" "}
        <code className="rounded bg-muted px-1 py-0.5">wavesmith doctor</code>.
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">How it works</summary>
          <p className="mt-1">
            If you keep the engine somewhere else, it only has to be started there. You can also choose a hosted music
            engine in Settings, on the computer.
          </p>
        </details>
      </div>
    );
  }

  if (state === "offline") {
    return (
      <div role="status" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">The music engine is not running.</span> New songs cannot be
        made until it starts. Demo mode does not need it.
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">How it works</summary>
          <p className="mt-1">
            Whoever set up this computer can restart Wavesmith in Terminal: {RESTART}. If the engine was never
            installed, run the installer again first, or choose a hosted music engine in Settings.
          </p>
        </details>
      </div>
    );
  }

  return (
    <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
      <span className="font-medium">Engine starting…</span> First run downloads several GB of
      model weights — this happens once. Warm-up takes about a minute with weights on disk.
      <span className="text-muted-foreground"> ({elapsed}s elapsed)</span>
      {elapsed >= 90 ? (
        <span className="mt-1 block text-muted-foreground">
          Models load on your first <strong>Forge</strong> — stem separation uses Demucs separately
          and does not need the engine. If Forge also fails, restart Wavesmith in Terminal: {RESTART}.
        </span>
      ) : null}
    </div>
  );
}
