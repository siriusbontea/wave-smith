/**
 * components/create/create-form.tsx — the Create composer.
 *
 * One screen a non-technical user can finish without docs: describe the song,
 * optionally set lyrics, language, style, and instrumental, then Forge.
 * Simple/Advanced tabs stay so duration, variations, and the finer controls
 * (BPM, key, seed, Enhance) remain reachable. Generate Lyrics follows the
 * connection setting: local Ollama by default, a hosted service only when chosen.
 *
 * Improve description asks the same writer as Generate Lyrics.
 *
 * Style tags have no engine field: they're appended to the prompt. What is in
 * the fields is kept in this browser (lib/create/draft.ts).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";
import { ShortDiskWarning } from "@/components/short-disk";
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
  hostedEngine,
  improveDescription,
  isAbortError,
  type ForgeParams,
  type LyricsResult,
} from "@/lib/client/api";
import { useSetupStatus } from "@/components/setup-gate";
import { NO_HOSTED_FORGE_DURING_SETUP } from "@/lib/setup/progress";
import { reportActionError } from "@/lib/client/report-error";
import { useHeldSubmit } from "@/lib/client/use-held-submit";
import { currentWriter } from "@/lib/client/writer";
import {
  type CreateDraft,
  DURATIONS,
  hiddenSettings,
  isEmptyDraft,
  KEPT_CHARS,
  nextStep,
  NO_SETTINGS,
  songSettings,
  stepText,
  useCreateDraft,
} from "@/lib/create/draft";
import { sentenceStart } from "@/lib/providers/catalog";
import { singableLines } from "@/lib/lyrics/timings";
import { VOCAL_LANGUAGES, VOCAL_LANGUAGE_LABELS, type VocalLanguage } from "@/lib/lyrics/language";
import { isTimeSignature, KEY_SCALES, TIME_SIGNATURES } from "@/lib/music";

/** The most lines a recogniser found in a 30-second song: docs/ENGINE_NOTES.md §9a. */
const LINES_IN_30_SECONDS = 3;

/** Six one-click presets (spec §9.2). */
const PRESETS = [
  { label: "Chill lo-fi sunset", prompt: "chill lo-fi hip hop, warm dusty samples, mellow sunset mood, soft vinyl crackle" },
  { label: "Hyperpop banger", prompt: "hyperpop banger, glitchy synths, pitched vocals, explosive drops, frenetic energy" },
  { label: "Epic orchestral trailer", prompt: "epic orchestral trailer music, soaring strings, thunderous percussion, brass swells, cinematic" },
  { label: "90s boom-bap", prompt: "90s boom-bap hip hop, dusty drum breaks, jazzy piano loop, head-nodding groove" },
  { label: "Synthwave night drive", prompt: "dreamy synthwave night drive, analog synths, steady beat, retro 80s atmosphere" },
  { label: "Acoustic folk ballad", prompt: "acoustic folk ballad, warm fingerpicked guitar, gentle voice, intimate and tender" },
] as const;

const LANGUAGE_OPTIONS: VocalLanguage[] = [...VOCAL_LANGUAGES].sort((a, b) =>
  VOCAL_LANGUAGE_LABELS[a].localeCompare(VOCAL_LANGUAGE_LABELS[b]),
);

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
  const hosted = hostedEngine(health);
  const { data: setup } = useSetupStatus();
  const waitForSetup = hosted !== null && setup?.running === true;

  // The fields live outside this page, so that leaving it loses nothing.
  const draft = useCreateDraft();
  const { set: setDraft, hydrate } = draft;
  const undoStep = nextStep(draft.past, draft);
  const redoStep = nextStep(draft.future, draft);
  const alsoSet = hiddenSettings(draft);
  useEffect(() => hydrate(), [hydrate]);
  const { prompt, lyrics, styleTags, instrumental, explicitLyrics, vocalLanguage } = draft;
  const { duration, variations, bpm, keyScale, timeSignature, seed } = draft;
  const setPrompt = (value: string) => setDraft({ prompt: value });
  const setLyrics = (value: string) => setDraft({ lyrics: value });
  const setStyleTags = (value: string) => setDraft({ styleTags: value });
  const setDuration = (value: string) => setDraft({ duration: value });
  const setVariations = (value: number) => setDraft({ variations: value });
  const setBpm = (value: string) => setDraft({ bpm: value });
  const setKeyScale = (value: string) => setDraft({ keyScale: value });
  const setTimeSignature = (value: string) => setDraft({ timeSignature: value });
  const [planNote, setPlanNote] = useState<string | null>(null);
  const [lyricsNotice, setLyricsNotice] = useState<string | null>(null);

  const held = useHeldSubmit();

  const forgeMutation = useMutation({
    mutationFn: forge,
    onMutate: () => [...draft.past, ...draft.future].map((step) => step.id),
    onSuccess: (result, _params, stepsThen) => {
      draft.forged(stepsThen);
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      if (result.merged) {
        toast("Already started", { description: "That click was already queued." });
        return;
      }
      toast("Forging…", {
        description: health?.mockEngine
          ? "Demo mode will save the sample clip. It does not generate new audio."
          : hosted
            ? `Track progress in the queue below. ${hosted.name} makes the song.`
            : "Track progress in the queue below. Audio stays on this computer.",
      });
    },
    onError: (err) => reportActionError("Couldn't start the forge", err),
  });

  const forgeNote = hosted ? `${hosted.name} makes the song.` : "Forge still runs locally.";

  // One click, one request: some writers cost money. The ref is set at once, and
  // `isPending` only after a render, which a fast second click can beat.
  const writing = useRef<AbortController | null>(null);
  // Counts up when the page is left or started over. An answer that was asked
  // for before that must not land in the draft.
  const round = useRef(0);
  const stopWriting = () => {
    round.current += 1;
    writing.current?.abort();
    writing.current = null;
  };
  // Leaving this page loses the answer, so stop the request too.
  useEffect(() => stopWriting, []);

  /** Runs one writer request, unless one is running. */
  function startWriting(ask: (stop: AbortController) => void) {
    if (writing.current) return;
    writing.current = new AbortController();
    ask(writing.current);
  }
  const doneWriting = (stop: AbortController) => {
    if (writing.current === stop) writing.current = null;
  };

  const promptBox = useRef<HTMLTextAreaElement>(null);
  const improveMutation = useMutation({
    mutationFn: ({ idea, stop }: { idea: string; stop: AbortController }) =>
      improveDescription(idea, instrumental, stop.signal),
    onSettled: (_result, _err, { stop }) => doneWriting(stop),
    onSuccess: ({ description, notice }) => draft.replace({ prompt: description }, { more: true, notice }),
    onError: (err) => {
      if (!isAbortError(err)) toast.error("Couldn't improve the description", { description: err.message });
    },
  });

  const lyricsMutation = useMutation({
    mutationFn: async ({ params, stop }: { params: Parameters<typeof generateLyrics>[0]; stop: AbortController }) => {
      const result = await generateLyrics(params, stop.signal);
      stop.signal.throwIfAborted();
      return result;
    },
    onSettled: (_result, _err, { stop }) => doneWriting(stop),
    onSuccess: (result: LyricsResult) => {
      const patch: Partial<CreateDraft> = { lyrics: result.lyrics };
      setLyricsNotice(result.notice);
      if (result.plan) {
        const bits = [
          result.plan.structure || null,
          result.plan.bpm ? `${result.plan.bpm} bpm` : null,
          result.plan.keyScale,
        ].filter(Boolean);
        const writer = result.service ?? "Grok";
        setPlanNote(
          bits.length
            ? `Plan from ${writer}: ${bits.join(" · ")}`
            : `${sentenceStart(writer)} drafted the lyrics. ${hosted ? `${hosted.name} makes the song.` : "Audio still forges locally."}`,
        );
        if (!bpm.trim() && result.plan.bpm) patch.bpm = String(result.plan.bpm);
        if (keyScale === "auto" && result.plan.keyScale) {
          const normalized = normalizeKeyScale(result.plan.keyScale);
          if (KEY_SCALES.includes(normalized)) patch.keyScale = normalized;
        }
        if (timeSignature === "auto" && result.plan.timeSignature) {
          patch.timeSignature = result.plan.timeSignature;
        }
        if (!styleTags.trim() && result.plan.styleTags.length) {
          patch.styleTags = result.plan.styleTags.join(", ");
        }
      } else {
        setPlanNote(null);
      }
      draft.replace(patch, { more: true });
      if (result.notice) {
        toast("Lyrics", { description: result.notice });
      } else if (result.source === "grok" || result.source === "grok-subscription") {
        toast.success("Lyrics ready", { description: `Grok drafted the words. ${forgeNote}` });
      } else if (result.source === "service" && result.service) {
        toast.success("Lyrics ready", {
          description: `${sentenceStart(result.service)} drafted the words. ${forgeNote}`,
        });
      }
    },
    onError: (err) => {
      if (!isAbortError(err)) toast.error("Lyric writing failed", { description: err.message });
    },
  });

  const enhanceMutation = useMutation({
    mutationFn: ({ params }: { params: Parameters<typeof enhance>[0]; asked: number }) => enhance(params),
    onSuccess: (plan, { asked }) => {
      if (asked !== round.current) return;
      const patch: Partial<CreateDraft> = {};
      if (plan.caption) patch.prompt = plan.caption;
      if (!instrumental && plan.lyrics) patch.lyrics = plan.lyrics;
      if (!bpm.trim() && plan.bpm) {
        const clamped = clampInt(plan.bpm, 30, 300);
        if (clamped !== undefined) patch.bpm = String(clamped);
      }
      if (keyScale === "auto" && plan.keyScale) {
        const normalized = normalizeKeyScale(plan.keyScale);
        if (KEY_SCALES.includes(normalized)) patch.keyScale = normalized;
      }
      if (timeSignature === "auto" && isTimeSignature(plan.timeSignature)) {
        patch.timeSignature = plan.timeSignature;
      }
      if (duration === "auto" && plan.durationS) {
        patch.duration = String(nearestDuration(plan.durationS));
      }
      draft.replace(patch, { more: true });
      toast("Enhanced", { description: "The plan is in the fields — edit anything, then Forge." });
    },
    onError: (err, { asked }) => {
      if (asked === round.current) toast.error("Enhance failed", { description: err.message });
    },
  });

  function buildParams(): ForgeParams {
    const fullPrompt = (
      styleTags.trim() ? `${prompt.trim()}, ${styleTags.trim()}` : prompt.trim()
    ).slice(0, 2000);
    const params: ForgeParams = { prompt: fullPrompt, instrumental, variations, ...songSettings(draft) };
    if (!instrumental && lyrics.trim()) params.lyrics = lyrics.slice(0, 10_000);
    if (!instrumental && vocalLanguage !== "auto") params.vocalLanguage = vocalLanguage;
    return params;
  }

  const canForge = prompt.trim().length > 0 && !forgeMutation.isPending && !held.busy && !healthError && !waitForSetup;
  // Only for the length that was measured, and only for the engine it was measured with.
  const sungLines = instrumental ? 0 : singableLines(lyrics).length;
  const tooManyLines = !hosted && duration === "30" && sungLines > LINES_IN_30_SECONDS;
  const connection = health?.connection;
  const service = connection?.service;
  const { hosted: writerName, available: lyricsAvailable } = currentWriter(health);
  const anyWriting = lyricsMutation.isPending || enhanceMutation.isPending || improveMutation.isPending;
  const enhanceReady =
    health?.mockEngine ||
    (!hosted && health?.engine.state === "ready" && health.engine.llmInitialized);

  function onForgeKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canForge) {
      event.preventDefault();
      void held
        .run("forge", (key) => forgeMutation.mutateAsync({ ...buildParams(), idempotencyKey: key }))
        .catch((err) => reportActionError("Couldn't start the forge", err));
    }
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
        <Label htmlFor="prompt-input" className="text-sm font-medium">
          Describe your song
        </Label>
        <Textarea
          ref={promptBox}
          id="prompt-input"
          data-testid="prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          dir="auto"
          onKeyDown={onForgeKey}
          placeholder="A late-night drive song, warm bass, soft vocals…"
          rows={4}
          className="mt-2 resize-none text-base"
          aria-describedby="prompt-hint"
        />
        <p id="prompt-hint" className="mt-2 text-xs text-muted-foreground">
          Write it like you would tell a friend. Press ⌘/Ctrl+Enter to forge.
          {health?.mockEngine
            ? " Demo mode plays a short sample. It does not make a new song."
            : hosted
              ? ` ${hosted.name} makes the song: your description and lyrics are sent to ${hosted.company}, once for each variation.`
              : health
                ? " Audio is made on this computer."
                : ""}
        </p>

        {lyricsAvailable || !isEmptyDraft(draft) ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {lyricsAvailable ? (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="improve-description"
                  aria-describedby={writerName ? "improve-sends" : undefined}
                  disabled={!prompt.trim() || anyWriting}
                  onClick={() => startWriting((stop) => improveMutation.mutate({ idea: prompt, stop }))}
                >
                  {improveMutation.isPending ? "Improving…" : "Improve description"}
                </Button>
                <InfoTip about="Improve description">
                  Rewrites your description with more detail, such as mood, instruments and voice. You can undo it.
                </InfoTip>
              </div>
            ) : null}
            {isEmptyDraft(draft) ? null : (
              <div className="ms-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="start-over"
                  onClick={() => {
                    stopWriting();
                    draft.clear();
                    setPlanNote(null);
                    setLyricsNotice(null);
                    promptBox.current?.focus();
                  }}
                >
                  Start over
                </Button>
                <InfoTip about="Start over">
                  {draft.kept
                    ? "Clears this page. Undo brings it all back until the next time you forge. Without Start over, what you enter stays in this browser."
                    : "Clears this page. Undo brings it all back until you forge or reload. This browser does not let Wavesmith keep what you enter."}
                </InfoTip>
              </div>
            )}
          </div>
        ) : null}
        <div className="text-xs text-muted-foreground" role="status" data-testid="draft-undo">
          {undoStep || redoStep ? (
            <div className="mt-2 flex flex-col gap-2">
              <p className="break-words">
                {undoStep?.fresh && undoStep.notice ? `${undoStep.notice} ` : ""}
                {undoStep ? `Undo brings back ${stepText(undoStep, draft)}. ` : ""}
                {redoStep ? `Redo brings back ${stepText(redoStep, draft)}. ` : ""}
                {`You can do this until you forge${draft.kept ? "" : " or close this page"}.`}
              </p>
              <div className="flex gap-2">
                {undoStep ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      draft.undo();
                      promptBox.current?.focus();
                    }}
                  >
                    Undo
                  </Button>
                ) : null}
                {redoStep ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      draft.redo();
                      promptBox.current?.focus();
                    }}
                  >
                    Redo
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        {draft.hydrated && !draft.kept && (!isEmptyDraft(draft) || undoStep || redoStep) ? (
          <p className="mt-2 text-xs text-destructive" role="status" data-testid="not-kept">
            This browser is not keeping what you enter here. Copy anything you need before you reload or close this page.
          </p>
        ) : null}
        {writerName && lyricsAvailable ? (
          <p id="improve-sends" className="mt-2 text-xs text-muted-foreground" data-testid="improve-sends">
            {`Improve description sends your description to ${writerName}, one request each time.`}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Song presets">
          {PRESETS.map((p) => (
            <Button
              key={p.label}
              variant="secondary"
              size="sm"
              data-testid="preset"
              onClick={() => draft.replace({ prompt: p.prompt }, { more: true })}
            >
              {p.label}
            </Button>
          ))}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch
              id="instrumental"
              checked={instrumental}
              onCheckedChange={(on) => setDraft({ instrumental: on })}
              aria-describedby="instrumental-hint"
            />
            <Label htmlFor="instrumental">Instrumental</Label>
            <span id="instrumental-hint" className="text-xs text-muted-foreground">
              {instrumental ? "No vocals." : "Vocals on."}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="vocal-language">Language</Label>
            <Select value={vocalLanguage} onValueChange={(code) => setDraft({ vocalLanguage: code })} disabled={instrumental}>
              <SelectTrigger id="vocal-language" data-testid="vocal-language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-64">
                <SelectItem value="auto">Auto — detect from the lyrics</SelectItem>
                {LANGUAGE_OPTIONS.map((code) => (
                  <SelectItem key={code} value={code}>
                    {VOCAL_LANGUAGE_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <TipLabel htmlFor="style-tags" tip="Genre, instruments or mood, with commas between them. They are added to the end of your description.">
              Style
            </TipLabel>
            <Input
              id="style-tags"
              data-testid="style-tags"
              value={styleTags}
              onChange={(e) => setStyleTags(e.target.value)}
              placeholder="shoegaze, dreamy, soft drums"
            />
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="lyrics">Lyrics</Label>
            <div className="flex flex-wrap items-center gap-2">
              {lyricsAvailable && (
                <>
                  <div className="flex items-center gap-1.5">
                    <Switch id="explicit" checked={explicitLyrics} onCheckedChange={(on) => setDraft({ explicitLyrics: on })} />
                    <Label htmlFor="explicit" className="text-xs text-muted-foreground">
                      Explicit
                    </Label>
                    <InfoTip about="Explicit">
                      Tells the writer that strong language is welcome. Wavesmith does not filter your own words either way.
                    </InfoTip>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="generate-lyrics"
                    disabled={!prompt.trim() || anyWriting || instrumental}
                    onClick={() => {
                      const params = {
                        prompt,
                        tags: styleTags
                          .split(",")
                          .map((t) => t.trim().slice(0, 40))
                          .filter(Boolean)
                          .slice(0, 10),
                        explicit: explicitLyrics,
                        language: vocalLanguage === "auto" ? undefined : vocalLanguage,
                      };
                      startWriting((stop) => lyricsMutation.mutate({ params, stop }));
                    }}
                  >
                    {lyricsMutation.isPending ? "Writing…" : writerName ? `Write with ${writerName}` : "Generate lyrics"}
                  </Button>
                </>
              )}
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="enhance"
                  disabled={!prompt.trim() || !enhanceReady || anyWriting}
                  onClick={() => {
                    // Enhance has no use for a seed.
                    const { bpm, keyScale, timeSignature, durationS } = songSettings(draft);
                    enhanceMutation.mutate({
                      asked: round.current,
                      params: { prompt, lyrics: instrumental ? "" : lyrics, bpm, keyScale, timeSignature, durationS },
                    });
                  }}
                >
                  {enhanceMutation.isPending ? "Enhancing…" : "Enhance"}
                </Button>
                <InfoTip about="Enhance">
                  {hosted
                    ? "Enhance needs the music engine on this computer."
                    : "Rewrites your description, and may replace your lyrics. Fills in length, BPM, key and time signature if you left them on Auto. You can undo it."}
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
                ? "Instrumental — no lyrics"
                : hosted
                  ? "[verse]\nYour lyrics…"
                  : "[verse]\nYour lyrics, passed to the engine exactly as written…"
            }
            rows={8}
            disabled={instrumental}
            dir="auto"
            className="font-mono text-sm"
          />
          <p className={lyrics.length > 10_000 ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {lyrics.length.toLocaleString()} / 10,000 characters
            {lyrics.length > 10_000 ? ". Only the first 10,000 will be used." : ""}
          </p>
          {prompt.length > 2_000 ? (
            <p className="text-xs text-destructive">The description is cut at 2,000 characters.</p>
          ) : prompt.trim().length + styleTags.trim().length + 2 > 2_000 && styleTags.trim() ? (
            <p className="text-xs text-destructive">The description and the style together are cut at 2,000 characters.</p>
          ) : null}
          {Math.max(prompt.length, lyrics.length, styleTags.length) > KEPT_CHARS ? (
            <p className="text-xs text-destructive" data-testid="too-long-to-keep">
              {`Only the first ${KEPT_CHARS.toLocaleString()} characters of each box are still here after you reload or close this page.`}
            </p>
          ) : null}
          {planNote ? <p className="text-xs text-muted-foreground">{planNote}</p> : null}
          {lyricsNotice ? (
            <p className="text-xs text-muted-foreground" role="status">
              {lyricsNotice}
            </p>
          ) : null}
          {lyricsNotice ? null : hosted ? (
            <p className="text-xs text-muted-foreground" data-testid="hosted-note">
              {writerName
                ? `Write with ${writerName} sends your description, style, language and the Explicit choice there. `
                : ""}
              Leave lyrics empty and {hosted.company} writes them. Wavesmith does not filter your text, but{" "}
              {hosted.company} applies its own rules and may refuse. Enhance, section edits and Make it longer need
              the engine on this computer.
            </p>
          ) : connection?.lyricsPolicy === "unrestricted" &&
            (connection.mode === "grok" || connection.mode === "grok-subscription") ? (
            <p className="text-xs text-muted-foreground">
              Unrestricted lyrics stays on this machine — Grok is not used.
            </p>
          ) : connection?.lyricsPolicy === "unrestricted" && connection.mode === "service" ? (
            <p className="text-xs text-muted-foreground">
              Unrestricted lyrics stays on this machine — {service?.name ?? "the other service"} is not used.
            </p>
          ) : connection?.mode === "service" ? (
            <p className="text-xs text-muted-foreground" data-testid="service-note">
              {writerName
                ? `Write with ${writerName} sends your description, style, language and the Explicit choice there. The song is still forged on this computer.`
                : "Another service is on, but it is not set up yet. Lyrics stay local until you finish in Settings on the computer."}
            </p>
          ) : connection?.mode === "grok-subscription" ? (
            <p className="text-xs text-muted-foreground">
              Write with Grok uses your Grok subscription through Grok Build. The song is still forged on this computer.
            </p>
          ) : connection?.mode === "grok" && !connection.grokConfigured ? (
            <p className="text-xs text-muted-foreground">
              Grok hybrid is on, but no key is set. Lyrics stay local until you add one in Settings.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Leave lyrics empty and Forge will write them locally. Your text is sent as-is — Wavesmith does not filter it.
            </p>
          )}
        </div>
      </div>

      <Tabs value={draft.tab} onValueChange={(tab) => setDraft({ tab: tab === "advanced" ? "advanced" : "simple" })}>
        <TabsList>
          <TabsTrigger value="simple">Simple</TabsTrigger>
          <TabsTrigger value="advanced" data-testid="advanced-tab">
            Advanced
          </TabsTrigger>
        </TabsList>

        <TabsContent value="simple" className="flex flex-col gap-4 pt-2">
          <DurationAndVariations
            duration={duration}
            setDuration={setDuration}
            variations={variations}
            setVariations={setVariations}
            durationId="duration-simple"
            variationsId="variations-label-simple"
          />
          {alsoSet ? (
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="hidden-settings">
              <p>
                Also set for this song: <span className="font-medium">{alsoSet}</span>.
                {hosted && draft.seed.trim() ? ` ${hosted.name} does not take a seed.` : ""}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  draft.replace(NO_SETTINGS);
                  promptBox.current?.focus();
                }}
              >
                Set back to Auto
              </Button>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="advanced" className="flex flex-col gap-4 pt-2">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <TipLabel htmlFor="bpm" tip="Beats per minute, the speed of the song. Around 70 is slow and around 170 is fast.">
                BPM
              </TipLabel>
              <Input
                id="bpm"
                type="number"
                min={30}
                max={300}
                value={bpm}
                placeholder="Auto"
                onChange={(e) => setBpm(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <TipLabel htmlFor="key-scale" tip="The home note and scale. Major often sounds brighter, minor often darker.">
                Key
              </TipLabel>
              <Select value={keyScale} onValueChange={setKeyScale}>
                <SelectTrigger id="key-scale">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="auto">Auto</SelectItem>
                  {KEY_SCALES.map((k) => (
                    <SelectItem key={k} value={k}>
                      {k}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <TipLabel htmlFor="time-signature" tip="How the beats are counted. Most pop and rock is 4/4, a waltz is 3/4, and 6/8 sways.">
                Time signature
              </TipLabel>
              <Select value={timeSignature} onValueChange={setTimeSignature}>
                <SelectTrigger id="time-signature">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto</SelectItem>
                  {TIME_SIGNATURES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <TipLabel
                htmlFor="seed"
                tip={
                  hosted
                    ? `${hosted.name} does not take a seed, so this number is not sent.`
                    : "The number the random choices start from. Keep it, and the other settings, to get close to the same song again."
                }
              >
                Seed
              </TipLabel>
              <Input
                id="seed"
                type="number"
                min={0}
                value={seed}
                placeholder="Random"
                onChange={(e) => setDraft({ seed: e.target.value })}
              />
            </div>
          </div>
          <DurationAndVariations
            duration={duration}
            setDuration={setDuration}
            variations={variations}
            setVariations={setVariations}
            durationId="duration-advanced"
            variationsId="variations-label-advanced"
          />
        </TabsContent>
      </Tabs>

      {healthError && (
        <p className="text-center text-sm text-destructive" data-testid="app-unreachable">
          Couldn&apos;t reach Wavesmith. Is it still running?
        </p>
      )}
      {tooManyLines ? (
        <p className="text-sm" role="status" data-testid="too-many-lines">
          These lyrics have {sungLines} lines, and a 30-second song may not sing them all. In our tests on one Mac, 30
          seconds held at most two or three of six lines. A speech recogniser counted them; nobody checked by ear. For more
          of the words, choose a longer Length.
        </p>
      ) : null}
      <ShortDiskWarning need="song" button="Forge" />
      <Button
        size="lg"
        data-testid="forge"
        aria-describedby={hosted ? "forge-cost" : undefined}
        className="ws-cta h-12 text-base font-semibold"
        disabled={!canForge}
        onClick={() => {
          void held
            .run("forge", (key) => forgeMutation.mutateAsync({ ...buildParams(), idempotencyKey: key }))
            .catch((err) => reportActionError("Couldn't start the forge", err));
        }}
      >
        {forgeMutation.isPending ? "Starting…" : "Forge"}
      </Button>
      {waitForSetup ? (
        <p id="forge-cost" className="text-center text-sm" data-testid="forge-waits" role="status">
          {NO_HOSTED_FORGE_DURING_SETUP}
        </p>
      ) : hosted ? (
        <p id="forge-cost" className="text-center text-sm text-muted-foreground" data-testid="forge-cost">
          {`Forge sends ${variations} ${variations === 1 ? "request" : "requests"} to ${hosted.company}, one for each variation. ${hosted.company} charges the key owner's account for each one.`}
        </p>
      ) : null}
    </div>
  );
}

/** A label with its explanation beside it, not inside it, so the field keeps its plain name. */
function TipLabel({ tip, children, ...label }: { tip: string; children: string; htmlFor?: string; id?: string }) {
  return (
    <div className="flex items-center gap-1">
      <Label {...label}>{children}</Label>
      <InfoTip about={children}>{tip}</InfoTip>
    </div>
  );
}

function DurationAndVariations({
  duration,
  setDuration,
  variations,
  setVariations,
  durationId,
  variationsId,
}: {
  duration: string;
  setDuration: (v: string) => void;
  variations: number;
  setVariations: (n: number) => void;
  durationId: string;
  variationsId: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="flex flex-col gap-1.5">
        <TipLabel htmlFor={durationId} tip="How long the song should be. On Auto, the length is chosen for you.">
          Length
        </TipLabel>
        <Select value={duration} onValueChange={setDuration}>
          <SelectTrigger id={durationId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DURATIONS.map((d) => (
              <SelectItem key={d.value} value={d.value}>
                {d.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <TipLabel id={variationsId} tip="How many versions to make at once. Each one becomes a song of its own in your library.">
          Variations
        </TipLabel>
        <div className="flex gap-1" role="group" aria-labelledby={variationsId}>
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
  );
}

function nearestDuration(s: number): number {
  const options = [30, 60, 120, 180, 300];
  return options.reduce((best, o) => (Math.abs(o - s) < Math.abs(best - s) ? o : best));
}
