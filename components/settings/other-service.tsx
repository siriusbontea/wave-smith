/**
 * components/settings/other-service.tsx — Settings → Connection, when
 * "Another service (your own key)" is selected.
 *
 * Choosing a service, then its address (custom only), model and key. What will
 * be sent is said above the key box, before there is a key. A saved key never
 * comes back to this page, only its last four characters.
 */
"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LYRIC_SERVICES, SERVICE_IDS, type ServiceId, whatIsSent } from "@/lib/providers/catalog";

export interface KeyState {
  source: "env" | "file" | "none";
  lastFour: string | null;
  /** A key file on this computer, used or not. */
  saved: { lastFour: string | null } | null;
}

interface Setup {
  model: string;
  key: KeyState;
}

/** GET /api/settings → connection.service. A phone gets the first three only. */
export interface OtherServiceState {
  id: ServiceId | null;
  name: string | null;
  configured: boolean;
  missing?: string | null;
  address?: string;
  setups?: Record<ServiceId, Setup>;
}

export type Save = (body: Record<string, unknown>) => Promise<{ keyRemoved?: boolean }>;

export function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="underline underline-offset-2 hover:text-foreground"
    >
      {children}
    </a>
  );
}

export function useSave(save: Save) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    // Do not keep a typed key in the mutation cache once it has been sent.
    gcTime: 0,
    onSuccess: async (reply) => {
      toast.success(
        reply.keyRemoved ? "Saved. The saved key was for the previous server, so it was removed." : "Saved",
      );
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (err) => toast.error("Couldn't save", { description: err.message }),
  });
}

export function OtherService({
  state,
  unrestricted,
  save,
}: {
  state: OtherServiceState;
  unrestricted: boolean;
  save: Save;
}) {
  const choose = useSave(save);
  const setup = state.id ? state.setups?.[state.id] : undefined;
  return (
    <div className="mt-4 grid gap-4" data-testid="other-service">
      <div className="grid gap-1.5">
        <Label htmlFor="lyric-service">Service</Label>
        <Select value={state.id ?? ""} onValueChange={(v) => choose.mutate({ lyricService: v })}>
          <SelectTrigger id="lyric-service" data-testid="lyric-service" className="w-full max-w-sm">
            <SelectValue placeholder="Choose a service" />
          </SelectTrigger>
          <SelectContent>
            {SERVICE_IDS.map((id) => (
              <SelectItem key={id} value={id}>
                {LYRIC_SERVICES[id].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {state.id && setup ? (
        <ServiceFields key={state.id} id={state.id} setup={setup} address={state.address ?? ""} save={save} />
      ) : null}
      <p className="text-sm font-medium" role="status" data-testid="service-status">
        {state.missing
          ? `${state.missing} Until that is done, only the local writer can write lyrics.`
          : unrestricted
            ? "Set up, but not used while lyrics are unrestricted."
            : "Set up. The key and the model are not checked until you ask for lyrics on Create."}
      </p>
    </div>
  );
}

function ServiceFields({ id, setup, address, save }: { id: ServiceId; setup: Setup; address: string; save: Save }) {
  const info = LYRIC_SERVICES[id];
  // null means "not touched", so a refresh can still update what is shown.
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState("");
  const change = useSave(save);

  const edits = {
    ...(draftAddress !== null && draftAddress.trim() !== address ? { address: draftAddress.trim() } : {}),
    ...(draftModel !== null && draftModel.trim() !== setup.model ? { model: draftModel.trim() } : {}),
    ...(draftKey.trim() ? { apiKey: draftKey.trim() } : {}),
  };
  const send = (body: Record<string, unknown>) =>
    change.mutate(
      { serviceSetup: { service: id, ...body } },
      {
        onSuccess: () => {
          setDraftAddress(null);
          setDraftModel(null);
          setDraftKey("");
          change.reset();
        },
      },
    );

  return (
    <>
      <div className="grid gap-2 text-sm text-muted-foreground">
        <p data-testid="service-sends">{whatIsSent(id)}</p>
        <p data-testid="service-rules">
          {info.rules} {info.policyUrl ? <Out href={info.policyUrl}>Read {info.label}&apos;s rules</Out> : null}
        </p>
      </div>
      {id === "custom" ? (
        <div className="grid gap-1.5">
          <Label htmlFor="service-address">Address</Label>
          <Input
            id="service-address"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={draftAddress ?? address}
            onChange={(e) => setDraftAddress(e.target.value)}
            placeholder="http://127.0.0.1:1234/v1"
            className="max-w-sm"
          />
          <p className="text-xs text-muted-foreground">
            A server that speaks the OpenAI chat format. Use https://, or http:// for one on this computer.
          </p>
          {setup.key.source === "env" ? (
            <p className="text-sm font-medium" data-testid="service-env-warning">
              Your {info.keyEnv} from the environment is sent to whatever address you save here. If a new server should
              not get that key, unset {info.keyEnv} and restart Wavesmith first.
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <Label htmlFor="service-model">Model</Label>
        <Input
          id="service-model"
          autoComplete="off"
          spellCheck={false}
          value={draftModel ?? setup.model}
          onChange={(e) => setDraftModel(e.target.value)}
          placeholder={info.defaultModel || "Model name"}
          className="max-w-sm"
        />
        <p className="text-xs text-muted-foreground">
          {info.modelHint} {info.defaultModel ? `Leave it empty for ${info.defaultModel}.` : ""}{" "}
          {info.modelsUrl ? <Out href={info.modelsUrl}>See the models</Out> : null}
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="service-key">{info.keyRequired ? `${info.label} API key` : "API key (if the server needs one)"}</Label>
        <Input
          id="service-key"
          type="password"
          autoComplete="off"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          placeholder={setup.key.saved ? "Replace saved key" : "Paste key"}
          className="max-w-sm"
        />
        <p className="text-xs text-muted-foreground" data-testid="service-key-note">
          <SavedKeyNote state={setup.key} keyEnv={info.keyEnv} />{" "}
          {id === "gemini" ? "Google Lyria, under Music engine, uses the same key. " : ""}
          {info.keyUrl ? <Out href={info.keyUrl}>Get a key from {info.label}</Out> : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          data-testid="service-save"
          disabled={Object.keys(edits).length === 0 || change.isPending}
          onClick={() => send(edits)}
        >
          Save
        </Button>
        {setup.key.saved ? (
          <Button variant="ghost" disabled={change.isPending} onClick={() => send({ clearApiKey: true })}>
            Remove saved key
          </Button>
        ) : null}
      </div>
    </>
  );
}

export function SavedKeyNote({ state, keyEnv }: { state: KeyState; keyEnv: string }) {
  if (state.source === "env") {
    return `Using ${keyEnv} from the environment${ending(state.lastFour)}. A key saved here is ignored until that variable is unset.`;
  }
  return state.saved
    ? `A key is saved on this computer${ending(state.lastFour)}. It is never shown again.`
    : "The key is saved in a file on this computer that is closed to other accounts. Some external drives do not enforce that.";
}

function ending(lastFour: string | null): string {
  return lastFour ? ` (ends in ${lastFour})` : "";
}

/** Saved keys that nothing else on this card shows, so none is forgotten on disk. */
export function UnusedKeys({
  state,
  inUse,
  xaiSaved,
  elevenLabs,
  save,
}: {
  state: OtherServiceState;
  /** Services whose key box is on screen, or whose key the music engine uses. */
  inUse: ReadonlyArray<ServiceId | null>;
  /** True when an xAI key is saved and its box is not on screen. */
  xaiSaved: boolean;
  /** A saved ElevenLabs key while its box is not on screen. */
  elevenLabs: KeyState["saved"];
  save: Save;
}) {
  const remove = useSave(save);
  const rows = SERVICE_IDS.flatMap((id) => {
    const saved = state.setups?.[id].key.saved;
    return saved && !inUse.includes(id)
      ? [{ label: LYRIC_SERVICES[id].label, lastFour: saved.lastFour, body: { serviceSetup: { service: id, clearApiKey: true } } }]
      : [];
  });
  const all = [
    ...rows,
    ...(elevenLabs
      ? [{ label: "ElevenLabs", lastFour: elevenLabs.lastFour, body: { clearElevenLabsApiKey: true } }]
      : []),
    ...(xaiSaved ? [{ label: "xAI", lastFour: null, body: { clearXaiApiKey: true } }] : []),
  ];
  if (all.length === 0) return null;
  return (
    <div className="mt-4 grid gap-2" data-testid="unused-keys">
      <h3 className="text-sm font-medium">Other saved keys</h3>
      <p className="text-xs text-muted-foreground">
        Saved on this computer and not used with the choices above. Remove the ones you no longer need.
      </p>
      <ul className="grid gap-1">
        {all.map(({ label, lastFour, body }) => (
          <li key={label} className="flex max-w-sm flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {label}
              {ending(lastFour)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove saved ${label} key`}
              disabled={remove.isPending}
              onClick={() => remove.mutate(body)}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
