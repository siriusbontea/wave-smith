/**
 * components/settings/music-engine.tsx — Settings → Engine → "Music engine".
 *
 * "This computer" is the default. The two hosted engines are labelled as not
 * tried with a real account, and what is sent, whose rules apply and what the
 * account needs are said before there is a key. A saved key never comes back to
 * this page, only its last four characters. A phone only sees the result.
 */
"use client";

import { useState } from "react";
import { type KeyState, Out, SavedKeyNote, type Save, useSave } from "@/components/settings/other-service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  HOSTED_ENGINE_IDS,
  HOSTED_ENGINES,
  type HostedEngineId,
  type MusicEngine as Engine,
  type MusicEngineSummary,
  whatIsSentForMusic,
} from "@/lib/engine/hosted-catalog";

/** GET /api/settings → musicEngine. A phone gets the summary only. */
export interface MusicEngineState extends MusicEngineSummary {
  selected?: Engine;
  keys?: Record<HostedEngineId, KeyState>;
}

/** Required wording: nobody has run these with a real account. */
const EXPERIMENTAL =
  "Experimental — written from the published API documents and not yet run against a live account.";

export function MusicEngine({ state, demo, save }: { state: MusicEngineState; demo: boolean; save: Save }) {
  const choose = useSave(save);
  const selected = state.selected ?? "local";
  return (
    <div className="mt-3 grid gap-4" data-testid="music-engine-settings">
      <div className="grid gap-1.5">
        <Label htmlFor="music-engine">Music engine</Label>
        <Select value={selected} onValueChange={(v) => choose.mutate({ musicEngine: v })}>
          <SelectTrigger id="music-engine" data-testid="music-engine" className="w-full max-w-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="local">This computer</SelectItem>
            {HOSTED_ENGINE_IDS.map((id) => (
              <SelectItem key={id} value={id}>
                {HOSTED_ENGINES[id].name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {selected === "local"
            ? "New songs are made on this computer. ElevenLabs Music and Google Lyria are optional, for people who already pay for one of them."
            : "Section edits, Make it longer and Enhance need “This computer”. Splitting into parts, notes files and lyric timing work with either."}
        </p>
      </div>
      {selected === "local" ? null : (
        <HostedFields
          key={selected}
          id={selected}
          keyState={state.keys?.[selected]}
          problem={state.problem}
          demo={demo}
          save={save}
        />
      )}
    </div>
  );
}

function HostedFields({
  id,
  keyState,
  problem,
  demo,
  save,
}: {
  id: HostedEngineId;
  keyState: KeyState | undefined;
  problem: string | null;
  demo: boolean;
  save: Save;
}) {
  const info = HOSTED_ENGINES[id];
  const [draft, setDraft] = useState("");
  const change = useSave(save);
  const send = (apiKey: string | null) => {
    const body =
      id === "elevenlabs"
        ? apiKey === null
          ? { clearElevenLabsApiKey: true }
          : { elevenLabsApiKey: apiKey }
        : { serviceSetup: { service: "gemini", ...(apiKey === null ? { clearApiKey: true } : { apiKey }) } };
    change.mutate(body, {
      onSuccess: () => {
        setDraft("");
        change.reset();
      },
    });
  };

  return (
    <>
      <p className="text-sm font-medium" data-testid="music-engine-experimental">
        {EXPERIMENTAL}
      </p>
      <div className="grid gap-2 text-sm text-muted-foreground">
        <p data-testid="music-engine-sends">{whatIsSentForMusic(id)}</p>
        <p data-testid="music-engine-rules">
          {info.rules} <Out href={info.rulesUrl}>Read {info.company}&apos;s rules</Out>
        </p>
        <p>
          {info.account} {info.differences}
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="music-key">{info.keyLabel}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="music-key"
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={keyState?.saved ? "Replace saved key" : "Paste key"}
            className="max-w-sm"
          />
          <Button
            variant="outline"
            data-testid="music-key-save"
            disabled={!draft.trim() || change.isPending}
            onClick={() => send(draft.trim())}
          >
            Save key
          </Button>
          {keyState?.saved ? (
            <Button variant="ghost" disabled={change.isPending} onClick={() => send(null)}>
              Remove saved key
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground" data-testid="music-key-note">
          {keyState ? <SavedKeyNote state={keyState} keyEnv={info.keyEnv} /> : null}{" "}
          {id === "lyria" ? "Lyrics by Google Gemini use the same key, so a change here is a change there. " : ""}
          <Out href={info.keyUrl}>Get a key from {info.company}</Out>
        </p>
      </div>
      <p className="text-sm font-medium" role="status" data-testid="music-engine-status">
        {demo
          ? "Demo mode is on, so nothing is sent and every song is the sample clip."
          : (problem ?? "Set up. The key is not checked until you forge a song.")}
      </p>
    </>
  );
}
