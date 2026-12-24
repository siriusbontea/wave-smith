/**
 * components/settings/music-engine-settings.tsx — choose what makes the music:
 * the engine on this computer (default), or an optional hosted service the
 * person already pays for.
 *
 * The hosted engines are marked Experimental and say why: they were built from
 * each provider's published instructions and have not been run against a live
 * paid account. Each one states what is sent, whose rules apply, where the
 * prices are, and which Create-page controls it ignores.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiKeyField } from "@/components/settings/api-key-field";
import { ChoiceCard, PrivacyFacts, StatusBadge } from "@/components/settings/choice-card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  fetchProviders,
  patchProviders,
  type AppSettingsView,
  type ProvidersView,
} from "@/lib/client/providers";
import { MUSIC_PROVIDER_INFO, type MusicProviderId } from "@/lib/providers/catalog";

export function MusicEngineSettings({ localStatus }: { localStatus: React.ReactNode }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["providers", false],
    queryFn: ({ signal }) => fetchProviders({}, signal),
    refetchInterval: 10_000,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["providers"] });
    void queryClient.invalidateQueries({ queryKey: ["health"] });
    void queryClient.invalidateQueries({ queryKey: ["settings"] });
  };
  const save = useMutation({
    mutationFn: (patch: Partial<AppSettingsView>) => patchProviders(patch),
    onSuccess: refresh,
    onError: (err) => toast.error("Could not save that choice", { description: err.message }),
  });

  if (!data) return <p className="mt-3 text-sm text-muted-foreground">Checking what is available…</p>;
  const chosen = data.settings.musicProvider;
  const choose = (id: MusicProviderId) => {
    if (id !== chosen) save.mutate({ musicProvider: id });
  };

  return (
    <div className="mt-3 flex flex-col gap-3">
      {data.mockEngine ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          Demo mode is on, so every song is the same built-in sample whatever is chosen here.
        </p>
      ) : null}
      <div role="radiogroup" aria-label="Music engine" className="flex flex-col gap-2">
        <ChoiceCard
          testId="engine-local"
          selected={chosen === "local"}
          onSelect={() => choose("local")}
          title={MUSIC_PROVIDER_INFO.local.label}
          summary={MUSIC_PROVIDER_INFO.local.summary}
        >
          {localStatus}
        </ChoiceCard>
        {(["elevenlabs", "lyria"] as const).map((id) => (
          <ChoiceCard
            key={id}
            testId={`engine-${id}`}
            selected={chosen === id}
            onSelect={() => choose(id)}
            title={MUSIC_PROVIDER_INFO[id].label}
            tag="Experimental"
            summary={MUSIC_PROVIDER_INFO[id].summary}
            badge={
              chosen === id ? (
                data.music.ready ? (
                  <StatusBadge tone="ok">Key saved</StatusBadge>
                ) : (
                  <StatusBadge tone="warn">Needs a key</StatusBadge>
                )
              ) : null
            }
          >
            <HostedEngine id={id} data={data} onSave={(patch) => save.mutate(patch)} onChanged={refresh} />
          </ChoiceCard>
        ))}
      </div>
    </div>
  );
}

function HostedEngine({
  id,
  data,
  onSave,
  onChanged,
}: {
  id: "elevenlabs" | "lyria";
  data: ProvidersView;
  onSave: (patch: Partial<AppSettingsView>) => void;
  onChanged: () => void;
}) {
  const info = MUSIC_PROVIDER_INFO[id];
  const model = id === "elevenlabs" ? data.settings.elevenLabsModel : data.settings.lyriaModel;
  const secretName = info.secret!;
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        Experimental: built from {info.label}&apos;s published instructions and not yet tried with a live paid
        account. If a song fails, switch back to “On this computer” — nothing else changes.
      </p>
      <ApiKeyField
        name={secretName}
        label={id === "lyria" ? "Gemini" : "ElevenLabs"}
        status={data.secrets[secretName]}
        keyUrl={info.keyUrl}
        onChanged={onChanged}
      />
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-model`}>Model</Label>
        <Select
          value={model}
          onValueChange={(v) => onSave(id === "elevenlabs" ? { elevenLabsModel: v } : { lyriaModel: v })}
        >
          <SelectTrigger id={`${id}-model`} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {info.models.map((m) => (
              <SelectItem key={m} value={m}>
                {m}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <PrivacyFacts
        sends={info.sends}
        rules={info.rules}
        policyUrl={info.policyUrl}
        policyLabel={`Read ${info.label}'s rules`}
      />
      <dl className="grid gap-1.5 text-sm">
        <div>
          <dt className="inline font-medium">Cost: </dt>
          <dd className="inline text-muted-foreground">
            Billed to your own account by {info.label}; Wavesmith adds nothing.{" "}
            {info.pricingUrl ? (
              <a href={info.pricingUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">
                See their prices
              </a>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="inline font-medium">Differences: </dt>
          <dd className="inline text-muted-foreground">{info.limits}</dd>
        </div>
      </dl>
    </div>
  );
}
