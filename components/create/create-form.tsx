/**
 * components/create/create-form.tsx — the Create page form (spec §9.2).
 *
 * Two tabs share one form state:
 *   Simple   — description, instrumental, length, takes. The engine plans
 *              lyrics and structure on its own.
 *   Advanced — lyrics editor (+ "Write lyrics" via the chosen lyric writer,
 *              + "Plan it for me" via the engine's planning model), style
 *              words, tempo, key, time signature, seed.
 *
 * Forge → POST /api/generate → the QueueStrip below tracks progress.
 * Style words have no engine field (M0): they're appended to the description.
 *
 * Wording rule for this screen: say what a control does for the song, never
 * how the software does it. Every non-obvious control carries an InfoTip.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect } from "react";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  enhance,
  fetchHealth,
  forge,
  generateLyrics,
  type ForgeParams,
} from "@/lib/client/api";
import { polishDescription } from "@/lib/client/providers";
import { useCreateDraft, type CreateDraft } from "@/lib/create/draft";
import { LYRICS_PROVIDER_INFO, isLyricsProvider } from "@/lib/providers/catalog";
import { TIME_SIGNATURES, isTimeSignature } from "@/lib/music";

/** Six one-click presets (spec §9.2). */
const PRESETS = [
  { label: "Chill lo-fi sunset", prompt: "chill lo-fi hip hop, warm dusty samples, mellow sunset mood, soft vinyl crackle" },
  { label: "Hyperpop banger", prompt: "hyperpop banger, glitchy synths, pitched vocals, explosive drops, frenetic energy" },
  { label: "Epic orchestral trailer", prompt: "epic orchestral trailer music, soaring strings, thunderous percussion, brass swells, cinematic" },
  { label: "90s boom-bap", prompt: "90s boom-bap hip hop, dusty drum breaks, jazzy piano loop, head-nodding groove" },
  { label: "Synthwave night drive", prompt: "dreamy synthwave night drive, analog synths, steady beat, retro 80s atmosphere" },
  { label: "Acoustic folk ballad", prompt: "acoustic folk ballad, warm fingerpicked guitar, gentle voice, intimate and tender" },
] as const;

const DURATIONS = [
  { value: "auto", label: "Let the engine decide" },
  { value: "30", label: "30 seconds" },
  { value: "60", label: "1 minute" },
  { value: "120", label: "2 minutes" },
  { value: "180", label: "3 minutes" },
  { value: "300", label: "5 minutes" },
] as const;

/** Selectable keys: note × ASCII accidental × mode (42 entries). The engine's
 *  full vocabulary also accepts Unicode ♯/♭ (70 total, M0) — plans coming back
 *  from the LM are normalized to ASCII so they always match this list. */
const KEY_SCALES = (() => {
  const notes = ["A", "B", "C", "D", "E", "F", "G"];
  const accidentals = ["", "#", "b"];
  const out: string[] = [];
  for (const n of notes) for (const a of accidentals) for (const m of ["major", "minor"]) out.push(`${n}${a} ${m}`);
  return out;
})();

/** "E♭ major" → "Eb major" (the engine LM emits Unicode accidentals, M0). */
function normalizeKeyScale(k: string): string {
  return k.replace("♯", "#").replace("♭", "b");
}

/** Clamp helpers: never let free-text input or LM plans 400 the strict API. */
function clampInt(raw: string | number, min: number, max: number): number | undefined {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
}

export function CreateForm() {
  const queryClient = useQueryClient();
  const { data: health, isError: healthError } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
    retry: 2,
  });

  // Shared form state (both tabs read/write the same forge payload). It lives
  // in the draft store, not in this component, so leaving the page or
  // reloading does not throw away a half-written song.
  const draft = useCreateDraft();
  const {
    prompt, instrumental, duration, variations, lyrics, styleTags,
    bpm, keyScale, timeSignature, seed, explicitLyrics, tab,
  } = draft;
  const setField = draft.set;
  const hydrateDraft = draft.hydrate;
  useEffect(() => hydrateDraft(), [hydrateDraft]);
  const setter =
    <K extends keyof CreateDraft>(key: K) =>
    (value: CreateDraft[K]) =>
      setField({ [key]: value } as Pick<CreateDraft, K>);
  const setPrompt = setter("prompt");
  const setInstrumental = setter("instrumental");
  const setDuration = setter("duration");
  const setVariations = setter("variations");
  const setLyrics = setter("lyrics");
  const setStyleTags = setter("styleTags");
  const setBpm = setter("bpm");
  const setKeyScale = setter("keyScale");
  const setTimeSignature = setter("timeSignature");
  const setSeed = setter("seed");
  const setExplicitLyrics = setter("explicitLyrics");

  const forgeMutation = useMutation({
    mutationFn: forge,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      toast("Making your song…", { description: "Progress is shown just below." });
    },
    onError: (err) => toast.error("Couldn't start your song", { description: err.message }),
  });

  const lyricsMutation = useMutation({
    mutationFn: generateLyrics,
    onSuccess: (text) => setLyrics(text),
    onError: (err) => toast.error("Couldn't write lyrics", { description: err.message }),
  });

  // "Improve description": the lyric writer rewrites the idea as a fuller
  // music description. The old text is one click away (Undo in the toast).
  const polishMutation = useMutation({
    mutationFn: polishDescription,
    onSuccess: (improved, original) => {
      setPrompt(improved);
      toast("Description improved", {
        description: "Edit it freely, or put your own words back.",
        action: { label: "Undo", onClick: () => setPrompt(original) },
      });
    },
    onError: (err) => toast.error("Couldn't improve the description", { description: err.message }),
  });

  const enhanceMutation = useMutation({
    mutationFn: enhance,
    onSuccess: (plan) => {
      // Populate the Advanced fields with the LM's plan for editing (spec §9.2)
      // — but never clobber values the user already chose: only fill fields
      // that are still on auto/empty.
      setPrompt(plan.caption || prompt);
      if (!instrumental && plan.lyrics) setLyrics(plan.lyrics);
      if (!bpm.trim() && plan.bpm) {
        const clamped = clampInt(plan.bpm, 30, 300);
        if (clamped !== undefined) setBpm(String(clamped));
      }
      if (keyScale === "auto" && plan.keyScale) {
        const normalized = normalizeKeyScale(plan.keyScale);
        if (KEY_SCALES.includes(normalized)) setKeyScale(normalized);
      }
      if (timeSignature === "auto" && isTimeSignature(plan.timeSignature)) {
        setTimeSignature(plan.timeSignature);
      }
      if (duration === "auto" && plan.durationS) {
        setDuration(String(nearestDuration(plan.durationS)));
      }
      toast("Song planned", { description: "The plan is in the boxes below — change anything, then Forge." });
    },
    onError: (err) => toast.error("Couldn't plan the song", { description: err.message }),
  });

  function buildParams(): ForgeParams {
    // Normalize everything the strict server schema would reject: free-text
    // numbers get rounded+clamped, the combined prompt is capped at 2000.
    const fullPrompt = (
      styleTags.trim() ? `${prompt.trim()}, ${styleTags.trim()}` : prompt.trim()
    ).slice(0, 2000);
    const params: ForgeParams = { prompt: fullPrompt, instrumental, variations };
    if (!instrumental && lyrics.trim()) params.lyrics = lyrics.slice(0, 10_000);
    if (duration !== "auto") params.durationS = Number(duration);
    if (bpm.trim()) {
      const v = clampInt(bpm, 30, 300);
      if (v !== undefined) params.bpm = v;
    }
    if (keyScale !== "auto") params.keyScale = keyScale;
    if (timeSignature !== "auto") params.timeSignature = timeSignature as ForgeParams["timeSignature"];
    if (seed.trim()) {
      const v = clampInt(seed, 0, 0xffffffff);
      if (v !== undefined) params.seed = v;
    }
    return params;
  }

  const canForge = prompt.trim().length > 0 && !forgeMutation.isPending && !healthError;
  const lyricsAvailable = health?.lyrics.available ?? false;
  const writerId = health?.lyrics.provider;
  const writerLabel = health?.mockEngine
    ? "Demo writer"
    : writerId && isLyricsProvider(writerId)
      ? LYRICS_PROVIDER_INFO[writerId].label
      : "";
  // Text leaves the computer for every writer except the local one.
  const writerIsRemote = !health?.mockEngine && (writerId === "grok-cli" || writerId === "api");
  const anyWriting = lyricsMutation.isPending || enhanceMutation.isPending || polishMutation.isPending;
  // Enhance needs the engine LM specifically — a "ready" engine whose LM init
  // failed would 503 forever (ENGINE_NOTES §2: LM init is never retried).
  const enhanceReady =
    health?.mockEngine ||
    (health?.engine.state === "ready" && health.engine.llmInitialized);

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      {/* Hero description */}
      <div className="flex flex-col gap-2">
        <Label htmlFor="prompt" className="sr-only">
          Describe the song you want
        </Label>
        <Textarea
          id="prompt"
          data-testid="prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the song you want — a mood, a style, instruments, who is singing…"
          rows={3}
          className="resize-none text-base"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            A few words are enough. More detail gives you more control.
          </p>
          {lyricsAvailable ? (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                data-testid="improve-description"
                disabled={!prompt.trim() || anyWriting}
                onClick={() => polishMutation.mutate(prompt)}
              >
                {polishMutation.isPending ? "Improving…" : "Improve description"}
              </Button>
              <InfoTip label="About Improve description">
                Rewrites your idea as a fuller music description — genre, mood, instruments, voice — using
                your lyric writer ({writerLabel}).
                {writerIsRemote ? " Your description is sent to that service." : " Nothing leaves this computer."}
              </InfoTip>
            </div>
          ) : null}
        </div>
      </div>

      {/* Starting points */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Starting points">
        {PRESETS.map((p) => (
          <Button
            key={p.label}
            variant="secondary"
            size="sm"
            data-testid="preset"
            onClick={() => setPrompt(p.prompt)}
          >
            {p.label}
          </Button>
        ))}
      </div>

      <Tabs value={tab} onValueChange={(v) => setField({ tab: v === "advanced" ? "advanced" : "simple" })}>
        <TabsList>
          <TabsTrigger value="simple">Simple</TabsTrigger>
          <TabsTrigger value="advanced" data-testid="advanced-tab">Advanced</TabsTrigger>
        </TabsList>

        {/* ── Simple ── */}
        <TabsContent value="simple" className="flex flex-col gap-4 pt-2">
          <div className="flex items-center gap-2">
            <Switch id="instrumental" checked={instrumental} onCheckedChange={setInstrumental} />
            <Label htmlFor="instrumental">Instrumental</Label>
            <InfoTip label="About instrumental">
              On: music only, no singing. Off: the song has vocals — if you give no lyrics, the engine
              writes them for you.
            </InfoTip>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="duration-simple" tip={LENGTH_TIP}>Length</FieldLabel>
              <Select value={duration} onValueChange={setDuration}>
                <SelectTrigger id="duration-simple"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DURATIONS.map((d) => (
                    <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel id="variations-label-simple" tip={TAKES_TIP}>Takes</FieldLabel>
              <div className="flex gap-1" role="group" aria-labelledby="variations-label-simple">
                {[1, 2, 3, 4].map((n) => (
                  <Button
                    key={n}
                    variant={variations === n ? "default" : "outline"}
                    size="sm"
                    className="flex-1"
                    aria-pressed={variations === n}
                    onClick={() => setVariations(n)}
                  >
                    {n}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ── Advanced ── */}
        <TabsContent value="advanced" className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor="lyrics" tip={LYRICS_TIP}>Lyrics</FieldLabel>
              <div className="flex flex-wrap items-center gap-3">
                {lyricsAvailable && (
                  <>
                    <div className="flex items-center gap-1.5">
                      <Switch id="explicit" checked={explicitLyrics} onCheckedChange={setExplicitLyrics} />
                      <Label htmlFor="explicit" className="text-xs text-muted-foreground">Explicit</Label>
                      <InfoTip label="About explicit lyrics">
                        Tells the lyric writer that strong language and adult themes are welcome. Wavesmith
                        never filters lyrics either way
                        {writerIsRemote ? "; the service you chose may still refuse or soften them." : "."}
                      </InfoTip>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid="generate-lyrics"
                      // Mutually exclusive with Enhance: both write the lyrics
                      // editor and both drive an LM on shared machine resources.
                      disabled={!prompt.trim() || instrumental || anyWriting}
                      onClick={() =>
                        lyricsMutation.mutate({
                          prompt,
                          // Clamp to the route schema (≤10 tags, ≤40 chars each).
                          tags: styleTags
                            ? styleTags
                                .split(",")
                                .map((t) => t.trim().slice(0, 40))
                                .filter(Boolean)
                                .slice(0, 10)
                            : [],
                          explicit: explicitLyrics,
                        })
                      }
                    >
                      {lyricsMutation.isPending ? "Writing…" : "Write lyrics"}
                    </Button>
                  </>
                )}
                <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="enhance"
                  disabled={!prompt.trim() || !enhanceReady || anyWriting}
                  onClick={() =>
                    enhanceMutation.mutate({
                      prompt,
                      lyrics: instrumental ? "" : lyrics,
                      // Pass the user's constraints — the LM honors provided
                      // values (M0: "user-provided values win" in the CoT).
                      ...(bpm.trim() && clampInt(bpm, 30, 300) !== undefined
                        ? { bpm: clampInt(bpm, 30, 300) }
                        : {}),
                      ...(keyScale !== "auto" ? { keyScale } : {}),
                      ...(duration !== "auto" ? { durationS: Number(duration) } : {}),
                      ...(timeSignature !== "auto"
                        ? { timeSignature: timeSignature as "2" | "3" | "4" | "6" }
                        : {}),
                    })
                  }
                >
                  {enhanceMutation.isPending ? "Planning…" : "Plan it for me"}
                </Button>
                <InfoTip label="About Plan it for me">
                  The music engine plans the whole song from your description — lyrics, tempo, key and
                  length — and fills in the boxes below so you can adjust them before you Forge. Anything
                  you already set is kept.
                </InfoTip>
                </div>
              </div>
            </div>
            <Textarea
              id="lyrics"
              data-testid="lyrics-input"
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              placeholder={
                instrumental
                  ? "Instrumental is on — no lyrics"
                  : "[Verse]\nYour words, sung exactly as written…\n\n[Chorus]\n…"
              }
              rows={8}
              disabled={instrumental}
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground" data-testid="writer-note">
              {lyricsAvailable ? (
                <>
                  Lyric writer: {writerLabel}.{" "}
                  {writerIsRemote ? "Your description is sent to that service. " : ""}
                </>
              ) : (
                "No lyric writer is set up — leave this empty and the engine writes its own, or "
              )}
              <Link href="/settings" className="underline underline-offset-2">
                {lyricsAvailable ? "Change" : "choose a lyric writer"}
              </Link>
              {lyricsAvailable ? "" : "."}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <FieldLabel
              htmlFor="style-tags"
              tip="Extra words that steer the sound — genres, moods, instruments, the kind of voice. Separate them with commas."
            >
              Style words
            </FieldLabel>
            <Input
              id="style-tags"
              value={styleTags}
              onChange={(e) => setStyleTags(e.target.value)}
              placeholder="e.g. shoegaze, dreamy, female vocals"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="bpm"
                tip="How fast the song is, in beats per minute. Around 70 is slow, 120 is a dance pulse, 170 is frantic. Leave empty to let the engine choose."
              >
                Tempo (BPM)
              </FieldLabel>
              <Input id="bpm" type="number" inputMode="numeric" min={30} max={300} value={bpm} placeholder="Auto"
                onChange={(e) => setBpm(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="key-scale"
                tip="The musical key. Major keys tend to sound bright, minor keys darker. Useful when the song has to fit with something you already have."
              >
                Key
              </FieldLabel>
              <Select value={keyScale} onValueChange={setKeyScale}>
                <SelectTrigger id="key-scale"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="auto">Auto</SelectItem>
                  {KEY_SCALES.map((k) => (
                    <SelectItem key={k} value={k}>{k}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="time-signature"
                tip="How the beats are grouped. 4/4 is most pop, rock and electronic music; 3/4 is a waltz; 6/8 has a rolling, swaying feel."
              >
                Time signature
              </FieldLabel>
              <Select value={timeSignature} onValueChange={setTimeSignature}>
                <SelectTrigger id="time-signature"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto</SelectItem>
                  {TIME_SIGNATURES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel
                htmlFor="seed"
                tip="A number that pins down the randomness. The same seed with the same settings gives the same song again. Leave empty for something new every time."
              >
                Seed
              </FieldLabel>
              <Input id="seed" type="number" inputMode="numeric" min={0} value={seed} placeholder="Random"
                onChange={(e) => setSeed(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <FieldLabel htmlFor="duration-advanced" tip={LENGTH_TIP}>Length</FieldLabel>
              <Select value={duration} onValueChange={setDuration}>
                <SelectTrigger id="duration-advanced"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DURATIONS.map((d) => (
                    <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <FieldLabel id="variations-label-advanced" tip={TAKES_TIP}>Takes</FieldLabel>
              <div className="flex gap-1" role="group" aria-labelledby="variations-label-advanced">
                {[1, 2, 3, 4].map((n) => (
                  <Button key={n} variant={variations === n ? "default" : "outline"} size="sm"
                    className="flex-1" aria-pressed={variations === n} onClick={() => setVariations(n)}>
                    {n}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Forge */}
      {healthError && (
        <p className="text-center text-sm text-destructive" data-testid="app-unreachable">
          Wavesmith has stopped responding. Quit it and start it again.
        </p>
      )}
      <Button
        size="lg"
        data-testid="forge"
        className="ws-cta h-12 text-base font-semibold"
        disabled={!canForge}
        onClick={() => forgeMutation.mutate(buildParams())}
      >
        {forgeMutation.isPending ? "Starting…" : "Forge"}
      </Button>
      {!prompt.trim() ? (
        <p className="-mt-3 text-center text-xs text-muted-foreground">
          Describe a song or pick a starting point above, then press Forge.
        </p>
      ) : null}
    </div>
  );
}

const LENGTH_TIP =
  "How long the song should be. Longer songs take longer to make. “Let the engine decide” picks a length that suits the lyrics.";
const TAKES_TIP =
  "How many versions to make in one go. Each take is a different performance of the same idea, so you can keep the one you like.";
const LYRICS_TIP =
  "The words to sing, exactly as you write them. Mark sections on their own line — [Verse], [Chorus], [Bridge] — so the engine knows the shape of the song. Leave empty and the engine writes lyrics itself.";

/** A field label with its "?" hint beside it. */
function FieldLabel({
  htmlFor,
  id,
  tip,
  children,
}: {
  htmlFor?: string;
  id?: string;
  tip: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={htmlFor} id={id}>
        {children}
      </Label>
      <InfoTip label={`About ${typeof children === "string" ? children.toLowerCase() : "this setting"}`}>{tip}</InfoTip>
    </div>
  );
}

function nearestDuration(s: number): number {
  const options = [30, 60, 120, 180, 300];
  return options.reduce((best, o) => (Math.abs(o - s) < Math.abs(best - s) ? o : best));
}
