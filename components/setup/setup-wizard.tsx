/**
 * components/setup/setup-wizard.tsx — first-run setup, also reachable any time
 * from Settings. Four steps, each skippable, nothing irreversible:
 *
 *   1. This computer — what was found, in plain words, and anything missing.
 *   2. Music engine  — is it running; which planning model suits this machine.
 *   3. Lyric writer  — a recommended local model with a one-click download,
 *                      or a Grok subscription / API key, or none.
 *   4. Ready         — the four things to know, then on to the first song.
 *
 * The wizard only reads the machine and saves choices; downloads start only
 * from an explicit button and show their size first.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { LyricWriterSettings } from "@/components/settings/lyric-writer-settings";
import { ModelDownload } from "@/components/setup/model-download";
import { Button } from "@/components/ui/button";
import { fetchHealth } from "@/lib/client/api";
import { fetchProviders, patchProviders, type AppSettingsView } from "@/lib/client/providers";
import { fetchSystem, type SystemView } from "@/lib/client/setup";
import { cn } from "@/lib/utils";

const STEPS = ["This computer", "Music engine", "Lyric writer", "Ready"] as const;

async function completeOnboarding(): Promise<void> {
  await fetch("/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ onboardingComplete: true }),
  });
}

export function SetupWizard() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const system = useQuery({ queryKey: ["system"], queryFn: ({ signal }) => fetchSystem(signal) });

  const finish = useMutation({
    mutationFn: completeOnboarding,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      router.push("/");
    },
  });

  return (
    <div className="flex flex-col gap-6" data-testid="setup-wizard">
      <ol className="flex flex-wrap gap-2" aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              data-testid={`setup-step-${i}`}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                i === step ? "border-primary/60 bg-accent/40 font-medium" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs tabular-nums">
                {i < step ? <Check className="size-3" aria-hidden /> : i + 1}
              </span>
              {name}
            </button>
          </li>
        ))}
      </ol>

      <section className="ws-surface rounded-xl border bg-card p-5" aria-live="polite">
        {system.isLoading ? (
          <p className="text-muted-foreground">Looking at this computer…</p>
        ) : system.isError || !system.data ? (
          <p className="text-destructive">Could not read this computer&apos;s details. Reload the page to try again.</p>
        ) : step === 0 ? (
          <ComputerStep system={system.data} />
        ) : step === 1 ? (
          <EngineStep system={system.data} onChanged={() => void system.refetch()} />
        ) : step === 2 ? (
          <WriterStep system={system.data} />
        ) : (
          <ReadyStep />
        )}
      </section>

      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" data-testid="setup-skip" onClick={() => finish.mutate()} disabled={finish.isPending}>
          {step === STEPS.length - 1 ? "Close setup" : "Skip setup"}
        </Button>
        <div className="flex gap-2">
          {step > 0 ? (
            <Button variant="outline" onClick={() => setStep((s) => s - 1)}>
              Back
            </Button>
          ) : null}
          {step < STEPS.length - 1 ? (
            <Button data-testid="setup-next" onClick={() => setStep((s) => s + 1)}>
              Next
            </Button>
          ) : (
            <Button className="ws-cta" data-testid="setup-finish" onClick={() => finish.mutate()} disabled={finish.isPending}>
              Make your first song
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function CheckRow({ ok, title, children }: { ok: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : "bg-amber-500/15 text-amber-600 dark:text-amber-300",
        )}
      >
        {ok ? <Check className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
      </span>
      <div className="min-w-0">
        <p className="font-medium">
          {title}
          <span className="sr-only">{ok ? " — ready" : " — needs attention"}</span>
        </p>
        {children ? <p className="text-sm text-muted-foreground">{children}</p> : null}
      </div>
    </li>
  );
}

function gbText(n: number | null): string {
  return n === null ? "unknown" : `${Math.round(n)} GB`;
}

function ComputerStep({ system }: { system: SystemView }) {
  const gpuLine =
    system.gpu.kind === "apple"
      ? `Apple Silicon — about ${Math.round(system.gpu.usableGb)} GB of the memory is available for making music.`
      : system.gpu.kind === "nvidia"
        ? `${system.gpu.name} with ${Math.round(system.gpu.usableGb)} GB of graphics memory.`
        : "No supported graphics card was found. Music will be made on the processor, which is much slower.";
  const lowDisk = system.diskFreeGb !== null && system.diskFreeGb < 15;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">This computer</h2>
        <p className="text-sm text-muted-foreground">
          Wavesmith looked at your hardware to suggest settings that fit. Nothing was changed.
        </p>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="system-summary">
        <div>
          <dt className="text-muted-foreground">Computer</dt>
          <dd>
            {system.os} · {system.cpu}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Memory</dt>
          <dd>{Math.round(system.memoryGb)} GB</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Graphics</dt>
          <dd>{gpuLine}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Free space for songs</dt>
          <dd>{gbText(system.diskFreeGb)}</dd>
        </div>
      </dl>
      <ul className="flex flex-col gap-3">
        <CheckRow ok={system.engine.installed} title="Music engine">
          {system.engine.installed
            ? "Installed on this computer."
            : "Not installed yet. Run the Wavesmith installer again, or see “Installing” in the Guide."}
        </CheckRow>
        <CheckRow ok={system.tools.ffmpeg} title="Audio tools">
          {system.tools.ffmpeg
            ? "Ready — used for MP3 downloads."
            : "ffmpeg is missing, so MP3 downloads will not work. The installer adds it."}
        </CheckRow>
        <CheckRow ok={system.tools.demucs} title="Stem separation">
          {system.tools.demucs
            ? "Ready — split a song into vocals, drums, bass and the rest."
            : "Not installed. Everything else works; the installer adds it."}
        </CheckRow>
        <CheckRow ok={system.tools.basicPitch} title="MIDI export">
          {system.tools.basicPitch
            ? "Ready — turn a song or a stem into notes for your music software."
            : "Not installed. Everything else works; the installer adds it."}
        </CheckRow>
        <CheckRow ok={!lowDisk} title="Disk space">
          {lowDisk
            ? `Only ${gbText(system.diskFreeGb)} free. Songs are large (about 10 MB a minute) and models are several GB — free some space before downloading more.`
            : "Enough room for songs and models."}
        </CheckRow>
      </ul>
    </div>
  );
}

function EngineStep({ system, onChanged }: { system: SystemView; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
  });
  const { data: providers } = useQuery({
    queryKey: ["providers", false],
    queryFn: ({ signal }) => fetchProviders({}, signal),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<AppSettingsView>) => patchProviders(patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["providers"] });
      toast.success("Saved — used the next time Wavesmith starts");
    },
    onError: (err) => toast.error("Could not save that choice", { description: err.message }),
  });

  const { tier, installedLms } = system.engine;
  const current = providers?.settings.engineLmModel ?? "";
  const state = health?.mockEngine ? "demo" : (health?.engine.state ?? "offline");
  const stateLine =
    state === "demo"
      ? "Demo mode: a built-in sample plays instead of new music."
      : state === "ready"
        ? "Running and ready."
        : state === "starting"
          ? "Starting up — the first start loads several GB and takes about a minute."
          : "Not running. Start Wavesmith with its launcher and the engine starts with it.";

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">Music engine</h2>
        <p className="text-sm text-muted-foreground">
          The engine makes the music on this computer. It is free, private and works offline.
        </p>
      </div>
      <ul className="flex flex-col gap-3">
        <CheckRow ok={state === "ready" || state === "demo"} title="Engine">
          {stateLine}
        </CheckRow>
      </ul>

      <div>
        <h3 className="font-medium">Planning model</h3>
        <p className="text-sm text-muted-foreground">
          Before making sound, the engine plans the song — structure, tempo, and lyrics if you gave none. A
          larger planning model plans better and needs more memory.
          {!tier.recommendedLm
            ? " With this little graphics memory the engine runs without one."
            : system.engine.tierSource === "engine"
              ? " The size marked Recommended is the engine's own pick after checking this computer."
              : " The size marked Recommended is an estimate from this computer's memory; the engine makes its own check once it is installed."}
        </p>
        <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="Planning model">
          {system.engineLmModels.map((m) => {
            const installed = installedLms.includes(m.name);
            const fits = tier.availableLms.includes(m.name as (typeof tier.availableLms)[number]);
            const selected = current === m.name;
            // What the running engine actually has loaded can differ from the
            // choice until Wavesmith is started again — say which is which.
            const loaded = health?.mockEngine ? null : (health?.engine.loadedLmModel ?? null);
            const status = loaded
              ? loaded === m.name
                ? "In use now"
                : selected
                  ? "Starts with Wavesmith next time"
                  : null
              : selected
                ? "In use"
                : null;
            return (
              <div
                key={m.name}
                className={cn("rounded-lg border p-3", selected ? "border-primary/60 bg-accent/30" : "border-border")}
                data-testid={`engine-lm-${m.name}`}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {m.label}
                      {tier.recommendedLm === m.name ? (
                        <span className="ml-2 rounded-full border border-primary/50 px-2 py-0.5 text-xs font-medium">
                          Recommended
                        </span>
                      ) : null}
                      {status ? <span className="ml-2 text-xs text-muted-foreground">{status}</span> : null}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {m.note}
                      {!fits ? " Too large for this computer's memory." : ""}
                    </p>
                  </div>
                  {installed ? (
                    <Button
                      variant="outline"
                      size="sm"
                      role="radio"
                      aria-checked={selected}
                      disabled={selected || save.isPending}
                      onClick={() => save.mutate({ engineLmModel: m.name })}
                    >
                      {selected ? "Selected" : "Use this"}
                    </Button>
                  ) : system.engine.installed && fits ? (
                    <ModelDownload kind="engine-model" model={m.name} sizeGb={m.downloadGb} onDone={onChanged} />
                  ) : (
                    <span className="text-xs text-muted-foreground">Not downloaded</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Already paying for ElevenLabs or Google&apos;s Gemini API? You can make music with those instead —
        see Settings → Music engine. It is entirely optional.
      </p>
    </div>
  );
}

function WriterStep({ system }: { system: SystemView }) {
  const queryClient = useQueryClient();
  const { data: providers } = useQuery({
    queryKey: ["providers", false],
    queryFn: ({ signal }) => fetchProviders({}, signal),
    refetchInterval: 10_000,
  });
  const use = useMutation({
    mutationFn: (model: string) => patchProviders({ lyricsProvider: "local", lyricsLocalModel: model }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["providers"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      toast.success("Lyric writer set");
    },
    onError: (err) => toast.error("Could not save that choice", { description: err.message }),
  });

  const rec = system.writer;
  const installed = (tag: string) =>
    (providers?.ollama.models ?? []).some((m) => m.name === tag || m.name === `${tag}:latest`);
  const ollamaRunning = providers?.ollama.running ?? false;
  const usingLocal = providers?.settings.lyricsProvider === "local";
  const current = providers?.settings.lyricsLocalModel ?? "";
  const lowDisk = system.ollamaDiskFreeGb !== null && system.ollamaDiskFreeGb < rec.model.downloadGb + 5;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold">Lyric writer</h2>
        <p className="text-sm text-muted-foreground">
          Optional. A writer drafts lyrics, tightens your description and suggests titles. Without one, the
          music engine still writes its own lyrics whenever you leave the lyrics box empty.
        </p>
      </div>

      <div className="rounded-lg border border-primary/40 bg-accent/20 p-4" data-testid="writer-recommendation">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Recommended for this computer
        </p>
        <p className="mt-1 text-base font-medium">
          {rec.model.label} <span className="font-normal text-muted-foreground">· {rec.model.downloadGb} GB download</span>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {rec.reason} {rec.model.note}
        </p>
        <div className="mt-3">
          {providers?.mockEngine ? (
            <p className="text-sm text-muted-foreground">Demo mode uses a built-in sample writer, so there is nothing to download.</p>
          ) : !ollamaRunning ? (
            <p className="text-sm">
              This runs through Ollama, a free app for running models, which is not running yet.{" "}
              <a href="https://ollama.com/download" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                Get Ollama
              </a>
              , open it, and this page will notice within a few seconds.
            </p>
          ) : installed(rec.model.tag) ? (
            usingLocal && current === rec.model.tag ? (
              <p className="flex items-center gap-2 text-sm font-medium" data-testid="writer-in-use">
                <Check className="size-4" aria-hidden /> Downloaded and in use.
              </p>
            ) : (
              <Button data-testid="writer-use-recommended" onClick={() => use.mutate(rec.model.tag)} disabled={use.isPending}>
                Use this writer
              </Button>
            )
          ) : (
            <div className="flex flex-col gap-2">
              {lowDisk ? (
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  Only {gbText(system.ollamaDiskFreeGb)} free where Ollama keeps models — free some space first.
                </p>
              ) : null}
              <ModelDownload
                kind="writer-model"
                model={rec.model.tag}
                sizeGb={rec.model.downloadGb}
                label="Download and use"
                onDone={() => use.mutate(rec.model.tag)}
              />
            </div>
          )}
        </div>
        {ollamaRunning && !providers?.mockEngine ? (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Other sizes</summary>
            <ul className="mt-2 flex flex-col gap-2">
              {system.writerModels
                .filter((m) => m.tag !== rec.model.tag)
                .map((m) => (
                  <li key={m.tag} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {m.label} <span className="font-normal text-muted-foreground">· {m.downloadGb} GB</span>
                      </p>
                      <p className="text-muted-foreground">{m.note}</p>
                    </div>
                    {installed(m.tag) ? (
                      <Button variant="outline" size="sm" onClick={() => use.mutate(m.tag)} disabled={use.isPending || (usingLocal && current === m.tag)}>
                        {usingLocal && current === m.tag ? "In use" : "Use this"}
                      </Button>
                    ) : (
                      <ModelDownload kind="writer-model" model={m.tag} sizeGb={m.downloadGb} onDone={() => use.mutate(m.tag)} />
                    )}
                  </li>
                ))}
            </ul>
          </details>
        ) : null}
      </div>

      <div>
        <h3 className="font-medium">Or choose another writer</h3>
        <p className="text-sm text-muted-foreground">
          Local is the default. The others use your own account and send your text to that service.
        </p>
        <LyricWriterSettings />
      </div>
    </div>
  );
}

function ReadyStep() {
  const tips = [
    ["Describe it", "On the Create page, say what you want to hear — a mood, a style, instruments. One line is enough."],
    ["Forge", "Press Forge. Wavesmith makes a few takes at once so you can pick a favourite."],
    ["Listen and keep", "Finished songs land in your Library. Press Space to play or pause from anywhere."],
    ["Take it further", "Open a song to edit its details, download it, split it into stems or export MIDI."],
  ] as const;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">You&apos;re ready</h2>
        <p className="text-sm text-muted-foreground">
          You can change anything here later in Settings, and the Guide is always in the menu.
        </p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2">
        {tips.map(([title, body], i) => (
          <li key={title} className="rounded-lg border p-3">
            <p className="font-medium">
              <span className="mr-2 text-muted-foreground">{i + 1}</span>
              {title}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
