/**
 * components/status-banner.tsx — the first-run honesty banner (spec §9.1).
 * Three states from /api/health: offline → how to start, or how to install;
 * starting → not up yet, or make the first song, or it is on its way, or no answer; ready → hidden.
 * With a hosted music engine there is nothing to start: only a missing key shows.
 * While an update has stopped Wavesmith, it says that, and not how to start it.
 * An unfinished setup is said here on Settings and the Guide, which it does not cover.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Fragment, useEffect } from "react";
import { useBlockingSetup, useSetupStatus } from "@/components/setup-gate";
import { fetchHealth, fetchJobs } from "@/lib/client/api";
import { notePageBuild, useUpdatingSince } from "@/lib/client/update";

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
  const { data, dataUpdatedAt, isError, isLoading } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
    retry: 2,
  });
  const state = data?.engine.state;
  const setup = useBlockingSetup();
  const { isPending: setupUnknown } = useSetupStatus();

  // For Settings, which loads the page again after an update.
  const build = data?.build;
  useEffect(() => notePageBuild(build), [build]);

  const updating = useUpdatingSince();
  // Unless Wavesmith has said since then that the update is over.
  const awayForUpdate = data?.update?.running === true || (updating !== null && !(data && dataUpdatedAt > updating + 60_000));

  if (isError && awayForUpdate) {
    return (
      <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm" data-testid="away-for-update">
        <span className="font-medium">Wavesmith is being updated.</span> It is stopped for a few minutes and comes back by
        itself.
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">If this line stays</summary>
          <p className="mt-1">
            On the computer, choose Start in Wavesmith&apos;s menu bar app, or open Terminal and type{" "}
            <code className="rounded bg-muted px-1 py-0.5">wavesmith start</code>. That finishes the update, or puts the version from
            before back.
          </p>
        </details>
      </div>
    );
  }

  if (isError) {
    return (
      <div role="status" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">Couldn&apos;t reach Wavesmith.</span> If this line stays, start it in Terminal, on the
        computer: <code className="rounded bg-muted px-1 py-0.5">wavesmith start</code>.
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

  // Until it is known whether setup is running, "restart Wavesmith" could be the wrong advice.
  if (isLoading || !data || state === "ready" || setupUnknown) return null;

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
        songs cannot be made until it is there and running. On the computer, run the
        Wavesmith installer again. The{" "}
        <Link href="/guide#installer" className="underline underline-offset-2">
          Guide
        </Link>{" "}
        shows how. To check the setup, type{" "}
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
        made until it starts. On the computer, restart Wavesmith in Terminal: {RESTART}.
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">How it works</summary>
          <p className="mt-1">
            The music engine is the program that makes the sound. If it was never installed, run the installer again
            instead, or choose a hosted music engine in Settings. Demo mode does not need it.
          </p>
        </details>
      </div>
    );
  }

  if (data.engine.booting) {
    return (
      <div role="status" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm" data-testid="engine-booting">
        <span className="font-medium">The music engine is starting.</span> The first time after an installation this can take
        a few minutes. You can already press <strong className="font-medium">Forge</strong>: the song is made as soon as the
        engine is up.
      </div>
    );
  }

  return <EngineStarting answered={data.engine.loadedModel !== null} />;
}

/**
 * The engine is there, but no model is ready. Nothing loads the models before the
 * first job (lib/queue), so waiting alone would not end this.
 */
function EngineStarting({ answered }: { answered: boolean }) {
  // The same question and pace as the queue on Create, which may not be on this page.
  const { data: jobs, isPending } = useQuery({
    queryKey: ["jobs"],
    queryFn: ({ signal }) => fetchJobs(signal),
    refetchInterval: 3000,
    enabled: answered,
  });
  const box = "border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm";

  // It names its song model even before loading it. No name: no answer in time (see describeInUse).
  if (!answered) {
    return (
      <div role="status" className={box} data-testid="engine-silent">
        <span className="font-medium">The music engine is busy or not answering.</span> If this line stays, restart Wavesmith
        in Terminal, on the computer: {RESTART}. A song that is being made then has to be forged again.
      </div>
    );
  }
  // Not yet known whether a song is on its way, and the two texts ask for opposite things.
  if (isPending) return null;
  if (jobs?.some((job) => job.type === "generate" && (job.status === "queued" || job.status === "running"))) {
    return (
      <div role="status" className={box} data-testid="engine-loading">
        <span className="font-medium">The music engine is loading its models for your song.</span> The first song takes longer
        than the ones after it. There is nothing else to do.
      </div>
    );
  }
  return (
    <div role="status" className={box} data-testid="engine-starting">
      <span className="font-medium">The music engine loads its models when you make the first song.</span> This is normal
      after a start. Describe a song on{" "}
      <Link href="/" className="underline underline-offset-2">
        Create
      </Link>{" "}
      and press <strong className="font-medium">Forge</strong>. The first one takes longer than the ones after it. If Forge
      fails, restart Wavesmith in Terminal, on the computer: {RESTART}.
    </div>
  );
}
