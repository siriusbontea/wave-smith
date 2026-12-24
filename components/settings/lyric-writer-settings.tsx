/**
 * components/settings/lyric-writer-settings.tsx — choose who helps with words:
 * a model on this computer (default), the person's Grok subscription, a
 * pay-per-use API key, or nobody.
 *
 * Every choice states what leaves the computer and whose content rules apply,
 * before it is selected. Nothing on this screen spends money except the
 * clearly labelled test button.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ApiKeyField } from "@/components/settings/api-key-field";
import { ChoiceCard, PrivacyFacts, StatusBadge } from "@/components/settings/choice-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  fetchApiModels,
  fetchProviders,
  patchProviders,
  testWriter,
  type AppSettingsView,
  type ProvidersView,
  type WriterTestResult,
} from "@/lib/client/providers";
import {
  API_PRESET_INFO,
  API_PRESETS,
  LYRICS_PROVIDER_INFO,
  type ApiPresetId,
  type LyricsProviderId,
} from "@/lib/providers/catalog";

const CLI_DEFAULT = "__default__";

function formatGb(bytes: number): string {
  return bytes > 0 ? `${(bytes / 1e9).toFixed(1)} GB` : "";
}

export function LyricWriterSettings({ onOpenSetup }: { onOpenSetup?: () => void }) {
  const queryClient = useQueryClient();
  // Grok details cost a one-second local check, so they are requested only
  // once the person shows interest in that choice.
  const [grokWanted, setGrokWanted] = useState(false);
  const { data } = useQuery({
    queryKey: ["providers", grokWanted],
    queryFn: ({ signal }) => fetchProviders({ grok: grokWanted }, signal),
    refetchInterval: 10_000,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["providers"] });
    void queryClient.invalidateQueries({ queryKey: ["health"] });
  };
  const save = useMutation({
    mutationFn: (patch: Partial<AppSettingsView>) => patchProviders(patch),
    onSuccess: refresh,
    onError: (err) => toast.error("Could not save that choice", { description: err.message }),
  });

  const [testResult, setTestResult] = useState<WriterTestResult | null>(null);
  const test = useMutation({
    mutationFn: testWriter,
    onSuccess: (result) => {
      setTestResult(result);
      refresh();
    },
  });

  if (!data) return <p className="mt-3 text-sm text-muted-foreground">Checking what is available…</p>;

  const { settings } = data;
  const chosen = settings.lyricsProvider;
  const choose = (id: LyricsProviderId) => {
    setTestResult(null);
    if (id === "grok-cli") setGrokWanted(true);
    if (id !== chosen) save.mutate({ lyricsProvider: id });
  };
  const ready = data.lyrics.available;

  return (
    <div className="mt-3 flex flex-col gap-3">
      {data.mockEngine ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          Demo mode is on, so lyrics come from a built-in sample instead of the writer chosen here.
        </p>
      ) : null}

      <div role="radiogroup" aria-label="Lyric writer" className="flex flex-col gap-2">
        <ChoiceCard
          testId="writer-local"
          selected={chosen === "local"}
          onSelect={() => choose("local")}
          title={LYRICS_PROVIDER_INFO.local.label}
          summary={LYRICS_PROVIDER_INFO.local.summary}
          badge={chosen === "local" ? <ReadyBadge ready={ready} /> : null}
        >
          <LocalWriter data={data} onPick={(model) => save.mutate({ lyricsLocalModel: model })} onOpenSetup={onOpenSetup} />
        </ChoiceCard>

        <ChoiceCard
          testId="writer-grok"
          selected={chosen === "grok-cli"}
          onSelect={() => choose("grok-cli")}
          title="Connect Grok (uses the Grok CLI)"
          summary={LYRICS_PROVIDER_INFO["grok-cli"].summary}
          badge={chosen === "grok-cli" ? <ReadyBadge ready={ready} /> : null}
        >
          <GrokWriter data={data} onPick={(model) => save.mutate({ grokCliModel: model })} />
        </ChoiceCard>

        <ChoiceCard
          testId="writer-api"
          selected={chosen === "api"}
          onSelect={() => choose("api")}
          title={LYRICS_PROVIDER_INFO.api.label}
          summary={LYRICS_PROVIDER_INFO.api.summary}
          badge={chosen === "api" ? <ReadyBadge ready={ready} /> : null}
        >
          <ApiWriter data={data} onSave={(patch) => save.mutate(patch)} onChanged={refresh} />
        </ChoiceCard>

        <ChoiceCard
          testId="writer-off"
          selected={chosen === "off"}
          onSelect={() => choose("off")}
          title={LYRICS_PROVIDER_INFO.off.label}
          summary={LYRICS_PROVIDER_INFO.off.summary}
        />
      </div>

      {chosen !== "off" ? (
        <div className="flex flex-col gap-2 border-t pt-3">
          {!ready && data.lyrics.reason ? (
            <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="writer-reason">
              {data.lyrics.reason}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              data-testid="writer-test"
              disabled={!ready || test.isPending}
              onClick={() => test.mutate()}
            >
              {test.isPending ? "Asking…" : "Send a test request"}
            </Button>
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {chosen === "local"
                ? "Asks the writer for a few song titles. Free — it runs here."
                : chosen === "grok-cli"
                  ? "Asks the writer for a few song titles. Uses a little of your Grok plan."
                  : "Asks the writer for a few song titles. Costs a fraction of a cent on your key."}
            </p>
          </div>
          {testResult ? (
            <p
              role="status"
              data-testid="writer-test-result"
              className={testResult.ok ? "text-sm" : "text-sm text-destructive"}
            >
              {testResult.ok
                ? `It works — answered in ${(testResult.seconds ?? 0).toFixed(1)} s${
                    testResult.model ? ` with ${testResult.model}` : ""
                  }: ${(testResult.sample ?? []).map((t) => `“${t}”`).join(", ")}`
                : (testResult.error ?? "The test request failed.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ReadyBadge({ ready }: { ready: boolean }) {
  return ready ? <StatusBadge tone="ok">Ready</StatusBadge> : <StatusBadge tone="warn">Needs attention</StatusBadge>;
}

function LocalWriter({
  data,
  onPick,
  onOpenSetup,
}: {
  data: ProvidersView;
  onPick: (model: string) => void;
  onOpenSetup?: () => void;
}) {
  const info = LYRICS_PROVIDER_INFO.local;
  const { models, running } = data.ollama;
  const current = data.settings.lyricsLocalModel;
  const installed = models.some((m) => m.name === current || m.name === `${current}:latest`);
  return (
    <div className="flex flex-col gap-3">
      {!running ? (
        <p className="text-sm">
          Ollama, the free app that runs writing models, is not running on this computer.{" "}
          <a href="https://ollama.com/download" target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
            Get Ollama
          </a>
          , open it, then come back here.
        </p>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="local-writer-model">Writing model</Label>
          <Select value={installed ? current : ""} onValueChange={onPick}>
            <SelectTrigger id="local-writer-model" className="w-full sm:w-80" data-testid="local-writer-model">
              <SelectValue placeholder={models.length ? `${current} — not downloaded` : "No models downloaded yet"} />
            </SelectTrigger>
            <SelectContent>
              {models.map((m) => (
                <SelectItem key={m.name} value={m.name}>
                  {m.name}
                  {m.sizeBytes ? ` · ${formatGb(m.sizeBytes)}` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            These are the models already on this computer.
            {onOpenSetup ? " Setup can recommend and download one that suits your hardware." : ""}
          </p>
        </div>
      )}
      {onOpenSetup ? (
        <div>
          <Button variant="outline" size="sm" onClick={onOpenSetup} data-testid="open-setup-from-writer">
            Recommend a model for this computer
          </Button>
        </div>
      ) : null}
      <PrivacyFacts sends={info.sends} rules={info.rules} policyUrl={info.policyUrl} />
    </div>
  );
}

function GrokWriter({ data, onPick }: { data: ProvidersView; onPick: (model: string) => void }) {
  const info = LYRICS_PROVIDER_INFO["grok-cli"];
  const grok = data.grok;
  return (
    <div className="flex flex-col gap-3">
      {!grok ? (
        <p className="text-sm text-muted-foreground">Looking for the Grok app…</p>
      ) : !grok.installed ? (
        <p className="text-sm">
          The Grok command-line app is not installed on this computer. Install it from xAI, sign in with your
          Grok account, then come back here.
        </p>
      ) : !grok.signedIn ? (
        <p className="text-sm">
          The Grok app is installed but not signed in. Open a terminal, run{" "}
          <code className="rounded bg-muted px-1 py-0.5">grok login</code>, then come back here.
        </p>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor="grok-model">Grok model</Label>
          <Select
            value={data.settings.grokCliModel || CLI_DEFAULT}
            onValueChange={(v) => onPick(v === CLI_DEFAULT ? "" : v)}
          >
            <SelectTrigger id="grok-model" className="w-full sm:w-80" data-testid="grok-model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={CLI_DEFAULT}>
                Grok&apos;s own default{grok.defaultModel ? ` (${grok.defaultModel})` : ""}
              </SelectItem>
              {grok.models.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Signed in. These are the models your plan offers.
          </p>
        </div>
      )}
      <PrivacyFacts sends={info.sends} rules={info.rules} policyUrl={info.policyUrl} />
      <p className="text-xs text-muted-foreground">
        Wavesmith runs the Grok app for you, one request at a time, with its tools and web search switched
        off. It uses a private settings folder so your own Grok rules and plugins are not sent along, and it
        never reads your Grok sign-in. Wavesmith is not affiliated with xAI.
      </p>
    </div>
  );
}

function ApiWriter({
  data,
  onSave,
  onChanged,
}: {
  data: ProvidersView;
  onSave: (patch: Partial<AppSettingsView>) => void;
  onChanged: () => void;
}) {
  const { settings } = data;
  const preset = API_PRESET_INFO[settings.lyricsApiPreset];
  const custom = preset.id === "custom";
  const secret = data.secrets[preset.secret];
  const [baseUrl, setBaseUrl] = useState(settings.lyricsApiBaseUrl);
  const [typedModel, setTypedModel] = useState(settings.lyricsApiModel);

  // Follow the saved values when the service changes (state reset during
  // render — the React-documented alternative to an effect).
  const [syncedFor, setSyncedFor] = useState(`${settings.lyricsApiPreset}|${settings.lyricsApiModel}`);
  const syncKey = `${settings.lyricsApiPreset}|${settings.lyricsApiModel}`;
  if (syncedFor !== syncKey) {
    setSyncedFor(syncKey);
    setTypedModel(settings.lyricsApiModel);
  }

  const canList = custom ? Boolean(settings.lyricsApiBaseUrl) : secret.set;
  const models = useQuery({
    queryKey: ["api-models", preset.id, settings.lyricsApiBaseUrl, secret.hint],
    queryFn: () => fetchApiModels(preset.id, custom ? settings.lyricsApiBaseUrl : undefined),
    enabled: canList,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const list = models.data ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="api-preset">Service</Label>
        <Select
          value={settings.lyricsApiPreset}
          onValueChange={(v) => onSave({ lyricsApiPreset: v as ApiPresetId })}
        >
          <SelectTrigger id="api-preset" className="w-full sm:w-80" data-testid="api-preset">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {API_PRESETS.map((id) => (
              <SelectItem key={id} value={id}>
                {API_PRESET_INFO[id].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {custom ? (
        <div className="grid gap-1.5">
          <Label htmlFor="api-base-url">Server address</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="api-base-url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:1234/v1"
              className="min-w-48 flex-1 font-mono"
              data-testid="api-base-url"
            />
            <Button
              variant="outline"
              disabled={baseUrl.trim() === settings.lyricsApiBaseUrl}
              onClick={() => onSave({ lyricsApiBaseUrl: baseUrl.trim() })}
            >
              Save address
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            The address ends in <code className="rounded bg-muted px-1">/v1</code> for most servers. A key is
            only needed if your server asks for one.
          </p>
        </div>
      ) : null}

      <ApiKeyField
        name={preset.secret}
        label={custom ? "Server" : preset.label}
        status={secret}
        keyUrl={preset.keyUrl}
        onChanged={onChanged}
      />

      <div className="grid gap-1.5">
        <Label htmlFor="api-model">Model</Label>
        {list.length > 0 ? (
          <Select value={list.includes(settings.lyricsApiModel) ? settings.lyricsApiModel : ""} onValueChange={(v) => onSave({ lyricsApiModel: v })}>
            <SelectTrigger id="api-model" className="w-full sm:w-80" data-testid="api-model">
              <SelectValue placeholder="Choose a model" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {list.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Input
              id="api-model"
              value={typedModel}
              onChange={(e) => setTypedModel(e.target.value)}
              placeholder="Model name, exactly as the service lists it"
              className="min-w-48 flex-1 font-mono"
              data-testid="api-model-input"
            />
            <Button
              variant="outline"
              disabled={!typedModel.trim() || typedModel.trim() === settings.lyricsApiModel}
              onClick={() => onSave({ lyricsApiModel: typedModel.trim() })}
            >
              Save model
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {models.isFetching
            ? "Loading the models your key can use…"
            : models.isError
              ? `Could not load the model list (${models.error.message}) — type the model name instead.`
              : list.length > 0
                ? "These are the models your key can use, loaded from the service."
                : canList
                  ? "The service listed no models — type the model name instead."
                  : custom
                    ? "Save the server address to load its models."
                    : "Save your key to load the models it can use."}
        </p>
      </div>

      <PrivacyFacts
        sends={LYRICS_PROVIDER_INFO.api.sends}
        rules={preset.rules}
        policyUrl={preset.policyUrl}
        policyLabel={`Read ${preset.label}'s content rules`}
      />
    </div>
  );
}
