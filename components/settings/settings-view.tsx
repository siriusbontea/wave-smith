/**
 * Settings page client UI (spec §9.5).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ShortDiskWarning } from "@/components/short-disk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Appearance } from "@/components/settings/appearance";
import { MusicEngine, type MusicEngineState } from "@/components/settings/music-engine";
import { type OtherServiceState, OtherService, UnusedKeys } from "@/components/settings/other-service";
import { PhoneAccess } from "@/components/settings/phone-access";
import { ThisComputer, WritingModel } from "@/components/settings/this-computer";
import { forge, withWavesmithHeaders } from "@/lib/client/api";
import { reportActionError } from "@/lib/client/report-error";
import { useHeldSubmit } from "@/lib/client/use-held-submit";

type ConnectionModeName = "local" | "grok" | "grok-subscription" | "service";

interface SettingsResponse {
  settings: Record<string, string>;
  paths: { dataDir: string; audioDir: string; engineDir: string } | null;
  client?: "mac" | "phone";
  storage: { audioBytes: number; dbBytes: number };
  engine: {
    state: string;
    modelsInitialized: boolean;
    llmInitialized: boolean;
    loadedModel: string | null;
    loadedLmModel: string | null;
  };
  musicEngine?: MusicEngineState;
  lyrics: { available: boolean; model: string };
  mockEngine: boolean;
  measuredGenerationS: number | null;
  extend?: { model: string; ready: boolean };
  connection?: {
    mode: ConnectionModeName;
    lyricsPolicy: "standard" | "unrestricted";
    grokConfigured: boolean;
    grokKeySource: "env" | "file" | "none";
    grokModel: string;
    modeFromEnv?: boolean;
    subscription?: {
      found: boolean;
      version: string;
      path: string | null;
      usage: {
        session: { requests: number; totalTokens: number; costUsd: number };
        today: { requests: number; totalTokens: number; costUsd: number };
      };
    };
    service?: OtherServiceState;
  };
}

function connectionLabel(connection: SettingsResponse["connection"]): string {
  const mode = connection?.mode;
  if (mode === "grok") return "Grok hybrid";
  if (mode === "grok-subscription") return "Grok subscription (via Grok Build)";
  if (mode === "service") return `another service (${connection?.service?.name ?? "none chosen yet"})`;
  return "local only";
}

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

function SubscriptionStatus({
  connection,
}: {
  connection: NonNullable<SettingsResponse["connection"]>;
}) {
  const sub = connection.subscription;
  const session = sub?.usage.session;
  const today = sub?.usage.today;
  return (
    <div className="mt-3 grid gap-1 text-sm text-muted-foreground" data-testid="grok-subscription">
      <p>
        Grok subscription (via Grok Build) uses the same weekly usage pool as Grok and Grok Build.
        Prompts go to xAI. Wavesmith does not read your Grok login file. The xAI API key is not used in this mode.
      </p>
      <p>
        {sub?.found
          ? `Grok Build ${sub.version}${sub.path ? ` (${sub.path})` : ""}.`
          : "Grok Build CLI was not found. Install it, then open Terminal and run grok login."}
      </p>
      <p>
        If lyrics say you are not signed in, open Terminal and run <code>grok login</code>.
      </p>
      <p data-testid="grok-usage">
        Grok subscription usage today: {today?.requests ?? 0} requests, {today?.totalTokens ?? 0} tokens,{" "}
        {money(today?.costUsd ?? 0)}. This session: {session?.requests ?? 0} requests,{" "}
        {session?.totalTokens ?? 0} tokens, {money(session?.costUsd ?? 0)}. Includes every writing request and a
        successful doctor --deep probe.
      </p>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch("/api/settings", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load settings");
  return res.json() as Promise<SettingsResponse>;
}

async function patchSettings(body: Record<string, unknown>): Promise<{ keyRemoved?: boolean }> {
  const res = await fetch(
    "/api/settings",
    withWavesmithHeaders({
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  const reply = (await res.json().catch(() => ({}))) as {
    keyRemoved?: boolean;
    error?: string;
    issues?: Array<{ message: string }>;
  };
  if (!res.ok) throw new Error(reply.issues?.[0]?.message ?? reply.error ?? "Failed to save settings");
  return reply;
}

export function SettingsView() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
    refetchInterval: 5000,
  });

  const themeMutation = useMutation({
    mutationFn: (t: string) => patchSettings({ theme: t }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings"] }),
  });

  const [keyDraft, setKeyDraft] = useState("");
  const held = useHeldSubmit();

  const connectionMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => patchSettings(body),
    onSuccess: () => {
      setKeyDraft("");
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      toast.success("Saved");
    },
    onError: (err) => toast.error("Couldn't save", { description: err.message }),
  });

  const testForge = useMutation({
    mutationFn: (idempotencyKey: string) =>
      forge({
        prompt: "short test jingle for health check",
        variations: 1,
        durationS: 10,
        test: true,
        idempotencyKey,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      toast.success(result.merged ? "Already started" : "Test generation queued — watch the queue on Create.");
    },
    onError: (err) => reportActionError("Test forge failed", err),
  });

  if (isLoading || !data) {
    return <p className="py-16 text-center text-muted-foreground">Loading settings…</p>;
  }

  const onPhone = data.client === "phone";
  // The engine that makes songs now. In demo mode that is the sample clip, whatever is selected.
  const hosted = data.musicEngine && data.musicEngine.id !== "local" ? data.musicEngine : null;
  const selectedEngine = data.musicEngine?.selected ?? "local";

  return (
    <div className="flex flex-col gap-8" data-testid="settings-page">
      <PhoneAccess />
      <section className="rounded-xl border bg-card p-4">
        <h2 className="font-medium">Engine</h2>
        {onPhone ? (
          <p className="mt-3 text-sm text-muted-foreground" data-testid="music-engine-phone">
            {hosted ? `${hosted.name} makes new songs.` : "New songs are made on the computer."} Change this on the
            computer.
            {hosted
              ? ` Your description and lyrics are sent to ${hosted.company}, and ${hosted.company} charges the owner's account for each variation.`
              : ""}
          </p>
        ) : data.musicEngine ? (
          <MusicEngine state={data.musicEngine} demo={data.mockEngine} save={patchSettings} />
        ) : null}
        <dl className="mt-3 grid gap-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Status</dt>
            <dd className="capitalize">{hosted ? (hosted.problem ? "No key" : "Key set") : data.engine.state}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Model</dt>
            <dd>{data.engine.loadedModel ?? "—"}</dd>
          </div>
          {hosted ? null : (
            <>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">LM</dt>
                <dd>{data.engine.loadedLmModel ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Extend model</dt>
                <dd>
                  {data.mockEngine
                    ? `${data.extend?.model ?? "acestep-v15-base"} (demo — weights not loaded)`
                    : data.extend?.ready
                      ? `${data.extend.model} on disk`
                      : `${data.extend?.model ?? "acestep-v15-base"} not downloaded`}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Measured gen time</dt>
                <dd>
                  {data.measuredGenerationS == null
                    ? "Not measured on this computer"
                    : `~${data.measuredGenerationS}s per 30s song`}
                </dd>
              </div>
            </>
          )}
        </dl>
        {data.mockEngine ? (
          <p className="mt-3 text-sm text-amber-950 dark:text-amber-100" role="status">
            Demo mode is on. Songs are a sample clip, not music this computer generated.
          </p>
        ) : null}
        {hosted ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Test generation is only for the engine on this computer, so a test never costs money.
          </p>
        ) : onPhone ? (
          <p className="mt-3 text-sm text-muted-foreground">Test generation is only on the computer itself.</p>
        ) : (
          <>
            <div className="mt-4 empty:hidden">
              <ShortDiskWarning need="song" button="Run test generation" />
            </div>
            <Button
              className="mt-4"
              variant="outline"
              data-testid="test-generation"
              onClick={() => {
                void held
                  .run("test", (key) => testForge.mutateAsync(key))
                  .catch((err) => reportActionError("Test forge failed", err));
              }}
              disabled={testForge.isPending || held.busy}
            >
              Run test generation
            </Button>
          </>
        )}
        {onPhone ? null : <ThisComputer hosted={hosted?.name ?? null} />}
      </section>

      <section className="rounded-xl border bg-card p-4" data-testid="connection-settings">
        <h2 className="font-medium">Connection</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          This is about writing: lyrics, a fuller description, and title ideas. Local only is the default and works with
          no network and no key. Grok hybrid can draft lyrics and a tempo, key, and structure, and so can another service with your own key. These
          only write words. Music engine, above, decides where the song is made.
        </p>
        {onPhone ? (
          <p className="mt-4 text-sm text-muted-foreground">
            Change this on the computer. Mode is {connectionLabel(data.connection)}. Lyrics are{" "}
            {data.connection?.lyricsPolicy === "unrestricted" ? "unrestricted" : "standard"}.
          </p>
        ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="connection-mode">Mode</Label>
            <Select
              value={data.connection?.mode ?? "local"}
              onValueChange={(v) => connectionMutation.mutate({ connectionMode: v })}
            >
              <SelectTrigger id="connection-mode" data-testid="connection-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="local">Local only</SelectItem>
                <SelectItem value="grok">Grok hybrid</SelectItem>
                <SelectItem value="grok-subscription">Grok subscription (via Grok Build)</SelectItem>
                <SelectItem value="service">Another service (your own key)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lyrics-policy">Lyrics</Label>
            <Select
              value={data.connection?.lyricsPolicy ?? "standard"}
              onValueChange={(v) => connectionMutation.mutate({ lyricsPolicy: v })}
            >
              <SelectTrigger id="lyrics-policy" data-testid="lyrics-policy">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="unrestricted">Unrestricted (local only)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        )}
        {data.connection?.modeFromEnv ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            WAVESMITH_CONNECTION_MODE is set, so this menu follows that value.
          </p>
        ) : null}
        {data.connection?.mode === "grok-subscription" ? (
          <SubscriptionStatus connection={data.connection} />
        ) : null}
        {data.connection?.lyricsPolicy === "unrestricted" ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            Unrestricted keeps Grok and every other lyrics service out of the path, even if one is selected.{" "}
            {hosted
              ? `It does not change the music engine: your lyrics are sent to ${hosted.company}, which applies its own rules.`
              : "Your lyrics go to the local engine as written."}{" "}
            Wavesmith does not add a content filter.
          </p>
        ) : null}
        {data.connection?.mode === "grok" && !data.connection.grokConfigured ? (
          <p className="mt-3 text-sm" role="status">
            No key yet, so only the local writer can write lyrics.
          </p>
        ) : null}
        {!onPhone && data.connection?.mode === "service" && data.connection.service ? (
          <OtherService
            state={data.connection.service}
            unrestricted={data.connection.lyricsPolicy === "unrestricted"}
            save={patchSettings}
          />
        ) : null}
        {data.client === "phone" ? (
          <p className="mt-4 text-sm text-muted-foreground">
            The API key stays on the computer. It is not sent to this phone.
          </p>
        ) : data.connection?.mode === "service" ? null : (
        <div className="mt-4 grid gap-1.5">
          <Label htmlFor="xai-key">xAI API key</Label>
          <p className="text-xs text-muted-foreground">
            {data.connection?.grokKeySource === "env"
              ? "Using XAI_API_KEY from the environment. A key saved here is ignored until that variable is unset."
              : data.connection?.grokConfigured
                ? "A key is saved on this computer (data/xai-api-key). It is never shown again."
                : "Optional. Not stored in git."}
            {data.connection?.grokModel ? ` Model: ${data.connection.grokModel}.` : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              id="xai-key"
              type="password"
              autoComplete="off"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={data.connection?.grokConfigured ? "Replace saved key" : "Paste key"}
              className="max-w-sm"
            />
            <Button
              variant="outline"
              disabled={!keyDraft.trim() || connectionMutation.isPending}
              onClick={() => connectionMutation.mutate({ xaiApiKey: keyDraft.trim() })}
            >
              Save key
            </Button>
            {data.connection?.grokKeySource === "file" ? (
              <Button
                variant="ghost"
                disabled={connectionMutation.isPending}
                onClick={() => connectionMutation.mutate({ clearXaiApiKey: true })}
              >
                Remove saved key
              </Button>
            ) : null}
          </div>
        </div>
        )}
        {!onPhone && data.connection?.service ? (
          <UnusedKeys
            state={data.connection.service}
            inUse={[
              data.connection.mode === "service" ? data.connection.service.id : null,
              selectedEngine === "lyria" ? "gemini" : null,
            ]}
            elevenLabs={selectedEngine === "elevenlabs" ? null : (data.musicEngine?.keys?.elevenlabs.saved ?? null)}
            xaiSaved={data.connection.mode === "service" && data.connection.grokKeySource === "file"}
            save={patchSettings}
          />
        ) : null}
      </section>

      <section className="rounded-xl border bg-card p-4">
        <h2 className="font-medium">Lyrics LLM (Ollama)</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {data.mockEngine
            ? "Demo writer. Ollama is not connected."
            : data.lyrics.available
              ? `Connected — model ${data.lyrics.model}`
              : `Not available. The local writer needs Ollama running, with the model ${data.lyrics.model}.`}
        </p>
        {onPhone ? null : <WritingModel />}
      </section>

      <Appearance onModeSaved={onPhone ? undefined : (mode) => themeMutation.mutate(mode)} />

      <section className="rounded-xl border bg-card p-4">
        <h2 className="font-medium">Storage</h2>
        <dl className="mt-3 grid gap-2 text-sm">
          {data.paths ? (
            <>
              <div className="flex min-w-0 justify-between gap-4">
                <dt className="shrink-0 text-muted-foreground">Data directory</dt>
                <dd className="truncate font-mono text-xs">{data.paths.dataDir}</dd>
              </div>
              <div className="flex min-w-0 justify-between gap-4">
                <dt className="shrink-0 text-muted-foreground">Audio directory</dt>
                <dd className="truncate font-mono text-xs">{data.paths.audioDir}</dd>
              </div>
            </>
          ) : null}
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Audio on disk</dt>
            <dd>{formatBytes(data.storage.audioBytes)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Database</dt>
            <dd>{formatBytes(data.storage.dbBytes)}</dd>
          </div>
        </dl>
        <div className="mt-4 flex gap-2">
          <a href="/api/library/export" download>
            <Button variant="outline" size="sm">Export library</Button>
          </a>
        </div>
      </section>

      <section className="rounded-xl border border-destructive/40 bg-card p-4">
        <h2 className="font-medium text-destructive">Danger zone</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Delete individual songs from the song view. Export your library JSON before making bulk changes.
        </p>
      </section>
    </div>
  );
}
