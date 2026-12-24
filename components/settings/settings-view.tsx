/**
 * Settings page client UI (spec §9.5).
 *
 * Sections, in the order people need them: what makes the music, who helps
 * with the words, how it looks, where the files are. Everything is phrased
 * for someone who makes music rather than software; the exact model names and
 * folders are still shown, as details rather than as the headline.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";
import { StatusBadge } from "@/components/settings/choice-card";
import { LyricWriterSettings } from "@/components/settings/lyric-writer-settings";
import { MusicEngineSettings } from "@/components/settings/music-engine-settings";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { forge } from "@/lib/client/api";
import { formatTime } from "@/lib/format";
import { useLook } from "@/lib/theme/store";

interface SettingsResponse {
  settings: Record<string, string>;
  paths: { dataDir: string; audioDir: string; engineDir: string };
  storage: { audioBytes: number; dbBytes: number };
  engine: {
    state: string;
    modelsInitialized: boolean;
    llmInitialized: boolean;
    loadedModel: string | null;
    loadedLmModel: string | null;
    provider?: string;
    problem?: string | null;
  };
  lyrics: { available: boolean; model: string };
  mockEngine: boolean;
  lastGeneration: { seconds: number; takes: number; songSeconds: number | null; finishedAt: number } | null;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function describeLastGeneration(last: SettingsResponse["lastGeneration"]): string {
  if (!last) return "No songs made yet";
  const secs = last.seconds < 10 ? last.seconds.toFixed(1) : String(Math.round(last.seconds));
  const takes = `${last.takes} ${last.takes === 1 ? "take" : "takes"}`;
  const length = last.songSeconds ? ` of ${formatTime(last.songSeconds)}` : "";
  return `${secs} s for ${takes}${length}`;
}

async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch("/api/settings", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load settings");
  return res.json() as Promise<SettingsResponse>;
}

async function patchSettings(body: Record<string, unknown>): Promise<void> {
  const res = await fetch("/api/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error("Failed to save settings");
}

const ENGINE_STATE: Record<string, { tone: "ok" | "warn" | "muted"; label: string; help: string }> = {
  ready: { tone: "ok", label: "Ready", help: "The engine is running and can make music now." },
  starting: {
    tone: "warn",
    label: "Starting up",
    help: "The engine is loading. The first start takes about a minute; the very first one also downloads several GB.",
  },
  offline: {
    tone: "warn",
    label: "Not running",
    help: "Start Wavesmith with its launcher and the engine starts with it.",
  },
};

function Row({ label, tip, children }: { label: string; tip?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="flex items-center gap-1 text-muted-foreground">
        {label}
        {tip ? <InfoTip label={`About ${label.toLowerCase()}`}>{tip}</InfoTip> : null}
      </dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

export function SettingsView() {
  const { theme, setTheme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
    refetchInterval: 5000,
  });

  const lookName = useLook((st) => st.look.name);
  const enableLab = useLook((st) => st.enableLab);

  const themeMutation = useMutation({
    mutationFn: (t: string) => patchSettings({ theme: t }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings"] }),
  });

  const testForge = useMutation({
    mutationFn: () => forge({ prompt: "short test jingle for health check", variations: 1, durationS: 10 }),
    onSuccess: () => {
      toast.success("Test song started", {
        description: "Watch its progress on the Create page.",
        action: { label: "Open Create", onClick: () => router.push("/") },
      });
    },
    onError: (err) => toast.error("Could not start the test song", { description: err.message }),
  });

  if (isLoading || !data) {
    return <p className="py-16 text-center text-muted-foreground">Loading settings…</p>;
  }

  const engineState = data.mockEngine
    ? { tone: "muted" as const, label: "Demo mode", help: "A built-in sample plays instead of new music." }
    : (ENGINE_STATE[data.engine.state] ?? ENGINE_STATE.offline!);

  const localEngineStatus = (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-2 text-sm">
        <Row label="Status" tip={engineState.help}>
          <StatusBadge tone={engineState.tone}>{engineState.label}</StatusBadge>
        </Row>
        <Row label="Sound model" tip="The model that turns a plan into audio.">
          {data.engine.loadedModel ?? "—"}
        </Row>
        <Row
          label="Planning model"
          tip="Plans each song before any sound is made: structure, tempo, and lyrics when you give none. Change its size in Setup."
        >
          {data.engine.loadedLmModel ?? "—"}
        </Row>
        <Row label="Last song took" tip="Measured on this computer the last time you made a song.">
          <span data-testid="last-generation">{describeLastGeneration(data.lastGeneration)}</span>
        </Row>
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          data-testid="test-generation"
          onClick={() => testForge.mutate()}
          disabled={testForge.isPending}
        >
          Make a 10-second test song
        </Button>
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          A quick way to check that everything works. It appears in your Library like any other song.
        </p>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-8" data-testid="settings-page">
      <section className="ws-surface rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-medium">Setup</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Check this computer and get model suggestions that fit it.
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href="/setup" data-testid="open-setup">
              Open setup
            </Link>
          </Button>
        </div>
      </section>

      <section id="music-engine" className="ws-surface scroll-mt-20 rounded-xl border bg-card p-4">
        <h2 className="font-medium">Music engine</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          What makes the music. The engine on this computer is the default; hosted services are optional and
          use your own account.
        </p>
        <MusicEngineSettings localStatus={localEngineStatus} />
      </section>

      <section id="lyric-writer" className="ws-surface scroll-mt-20 rounded-xl border bg-card p-4">
        <h2 className="font-medium">Lyric writer</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Optional help with words: drafting lyrics, tightening a description, suggesting titles. Wavesmith
          never filters what you write; each choice below says whose rules apply.
        </p>
        <LyricWriterSettings onOpenSetup={() => router.push("/setup")} />
      </section>

      <section id="appearance" className="ws-surface scroll-mt-20 rounded-xl border bg-card p-4">
        <h2 className="font-medium">Appearance</h2>
        <div className="mt-3 flex items-center gap-3">
          <Label htmlFor="theme">Theme</Label>
          <Select
            value={theme ?? "dark"}
            onValueChange={(v) => {
              setTheme(v);
              themeMutation.mutate(v);
            }}
          >
            <SelectTrigger id="theme" className="w-44" data-testid="theme-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dark">Dark</SelectItem>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="system">Match my computer</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              Look: <span className="font-medium">{lookName}</span>
            </p>
            <p className="text-sm text-muted-foreground">
              Try other colours, fonts, shapes and layouts live. Changes stay in this browser.
            </p>
          </div>
          <Button variant="outline" data-testid="open-look-lab" onClick={enableLab}>
            Open Look &amp; Feel lab
          </Button>
        </div>
      </section>

      <section id="your-files" className="ws-surface scroll-mt-20 rounded-xl border bg-card p-4">
        <h2 className="font-medium">Your files</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Everything you make stays in one folder on this computer. Back it up like any other folder.
        </p>
        <dl className="mt-3 grid gap-2 text-sm">
          <Row label="Songs folder">
            <span className="block truncate font-mono text-xs" title={data.paths.audioDir}>
              {data.paths.audioDir}
            </span>
          </Row>
          <Row label="Songs take up">{formatBytes(data.storage.audioBytes)}</Row>
          <Row label="Library index" tip="The list of your songs and their details. The audio itself is in the songs folder.">
            {formatBytes(data.storage.dbBytes)}
          </Row>
        </dl>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <a href="/api/library/export" download>
              Export song list
            </a>
          </Button>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            Saves titles, lyrics and details as one file. Audio is not included — copy the songs folder for
            that.
          </p>
        </div>
      </section>

      <section className="ws-surface rounded-xl border bg-card p-4">
        <h2 className="font-medium">Deleting songs</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Songs are deleted one at a time from their own page, and a deleted song cannot be brought back.
          Export your song list first if you are clearing out a lot.
        </p>
      </section>
    </div>
  );
}
