/**
 * components/library/song-view.tsx — full song view (spec §9.3).
 * Waveform, details editor (with title suggestions from the lyric writer),
 * lyrics, downloads, stems, MIDI, delete. Wording is for musicians: what a
 * button gives you, not which program produces it.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Pause, Play, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CoverArt } from "@/components/cover-art";
import { InfoTip } from "@/components/info-tip";
import { Waveform } from "@/components/waveform";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteSong,
  fetchHealth,
  fetchJobs,
  fetchSong,
  forgeMidi,
  forgeStems,
  isAbortError,
  patchSong,
  type JobView,
  type MidiView,
  type SongView,
} from "@/lib/client/api";
import { suggestTitles } from "@/lib/client/providers";
import { usePlayer } from "@/lib/audio/store";
import { formatDate, formatTime } from "@/lib/format";
import { TIME_SIGNATURES } from "@/lib/music";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const MIDI_SOURCES = ["master", "vocals", "drums", "bass", "other"] as const;
type MidiSource = (typeof MIDI_SOURCES)[number];

function JobProgress({ job, label }: { job: JobView; label: string }) {
  const pct = Math.round((job.progress ?? 0) * 100);
  return (
    <div className="mt-3 flex flex-col gap-1.5" data-testid={`${label}-job-progress`}>
      {job.status === "queued" ? (
        <p className="text-sm text-muted-foreground">Waiting in line — Wavesmith does one thing at a time…</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="truncate text-muted-foreground">{job.stage ?? "Working…"}</span>
            <span className="shrink-0 tabular-nums">{pct}%</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          {pct < 20 ? (
            <p className="text-xs text-muted-foreground">
              This can take a few minutes for a long song, and the bar moves in jumps. You can keep
              listening meanwhile.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function SongView({ id }: { id: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: song, isLoading } = useQuery({
    queryKey: ["song", id],
    queryFn: ({ signal }) => fetchSong(id, signal),
  });
  const { data: jobs } = useQuery({
    queryKey: ["jobs"],
    queryFn: ({ signal }) => fetchJobs(signal),
    refetchInterval: (q) => {
      const active = q.state.data?.some((j) => j.status === "queued" || j.status === "running");
      return active ? 1000 : false;
    },
  });

  const { current, isPlaying, load, toggle, setRate, playbackRate } = usePlayer();
  const [title, setTitle] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [bpm, setBpm] = useState("");
  const [keyScale, setKeyScale] = useState("");
  const [timeSig, setTimeSig] = useState<string>("");
  const [midiSource, setMidiSource] = useState<MidiSource>("master");
  const [titleIdeas, setTitleIdeas] = useState<string[]>([]);

  // Title suggestions need a lyric writer; the button is hidden without one.
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 10_000,
  });
  const writerAvailable = health?.lyrics.available ?? false;
  const titlesMutation = useMutation({
    mutationFn: () => suggestTitles(song!.prompt, lyrics.trim() ? lyrics : undefined),
    onSuccess: (ideas) => setTitleIdeas(ideas),
    onError: (err) => toast.error("Couldn't suggest titles", { description: err.message }),
  });

  // Fill the editor whenever a new copy of the song arrives (first load, or a
  // refetch after saving). Done during render — React's documented pattern for
  // resetting state when incoming data changes — rather than in an effect,
  // which would paint the stale values once before correcting them.
  const [filledFrom, setFilledFrom] = useState<typeof song>(undefined);
  if (song && filledFrom !== song) {
    setFilledFrom(song);
    setTitle(song.title);
    setLyrics(song.lyrics ?? "");
    setBpm(song.bpm != null ? String(song.bpm) : "");
    setKeyScale(song.keyScale ?? "");
    setTimeSig(song.timeSignature ?? "");
  }

  // Stage this song in the shared player without autoplay, so Play and the
  // waveform are ready — unless a DIFFERENT song is playing right now. Opening
  // a page to read lyrics or grab a download must not cut the music off; the
  // waveform shows a preview instead and Play switches songs.
  useEffect(() => {
    if (!song) return;
    const player = usePlayer.getState();
    if (player.isPlaying && player.current && player.current.id !== song.id) return;
    load(
      {
        id: song.id,
        title: song.title,
        artSeed: song.artSeed,
        audioPath: song.audioPath,
        durationS: song.durationS,
      },
      false,
    );
  }, [song, load]);

  const saveMutation = useMutation({
    mutationFn: () =>
      patchSong(id, {
        title: title.trim() || song!.title,
        lyrics: lyrics.trim() ? lyrics : null,
        bpm: bpm ? Number(bpm) : null,
        keyScale: keyScale || null,
        timeSignature: (timeSig as "2" | "3" | "4" | "6") || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["song", id] });
      void queryClient.invalidateQueries({ queryKey: ["songs"] });
      toast.success("Saved");
    },
    onError: (err) => toast.error("Couldn't save your changes", { description: err.message }),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteSong(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["songs"] });
      router.push("/library");
      toast.success("Song deleted");
    },
    onError: (err) => toast.error("Couldn't delete the song", { description: err.message }),
  });

  const stemsMutation = useMutation({
    mutationFn: () => forgeStems(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      toast.success("Splitting into stems", {
        description: "This takes a few minutes. You can keep listening.",
      });
    },
    onError: (err) => {
      if (isAbortError(err)) return;
      toast.error("Couldn't start splitting into stems", { description: err.message });
    },
  });

  const stemsJob = jobs?.find(
    (j) =>
      j.type === "stems" &&
      j.songId === id &&
      (j.status === "queued" || j.status === "running"),
  );
  const stemsReady = (song?.stems?.length ?? 0) === 4;

  const refreshedStemsJobRef = useRef<string | null>(null);
  useEffect(() => {
    const done = jobs?.find(
      (j) =>
        j.type === "stems" &&
        j.status === "succeeded" &&
        j.songId === id,
    );
    if (!done || refreshedStemsJobRef.current === done.id) return;
    refreshedStemsJobRef.current = done.id;
    void queryClient.invalidateQueries({ queryKey: ["song", id] });
  }, [jobs, id, queryClient]);

  const midiMutation = useMutation({
    mutationFn: (source: MidiSource) => forgeMidi(id, source),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      toast.success("Working out the notes", {
        description: "This takes a minute or two. You can keep listening.",
      });
    },
    onError: (err) => {
      if (isAbortError(err)) return;
      toast.error("Couldn't start the MIDI export", { description: err.message });
    },
  });

  const midiJob = jobs?.find(
    (j) =>
      j.type === "midi" &&
      j.songId === id &&
      (j.status === "queued" || j.status === "running"),
  );

  const refreshedMidiJobRef = useRef<string | null>(null);
  useEffect(() => {
    const done = jobs?.find(
      (j) => j.type === "midi" && j.status === "succeeded" && j.songId === id,
    );
    if (!done || refreshedMidiJobRef.current === done.id) return;
    refreshedMidiJobRef.current = done.id;
    void queryClient.invalidateQueries({ queryKey: ["song", id] });
  }, [jobs, id, queryClient]);

  const midiBySource = new Map((song?.midi ?? []).map((m) => [m.source, m]));
  const midiSourceOptions: MidiSource[] = stemsReady
    ? [...MIDI_SOURCES]
    : ["master"];

  if (isLoading || !song) {
    return <p className="py-16 text-center text-muted-foreground">{isLoading ? "Loading…" : "Song not found."}</p>;
  }

  const isCurrent = current?.id === song.id;

  return (
    <div className="flex flex-col gap-8" data-testid="song-view">
      <div className="flex flex-wrap items-start gap-6">
        <CoverArt seed={song.artSeed} className="size-40 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{song.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {song.durationS ? formatTime(song.durationS) : "—"} · {formatDate(song.createdAt)}
            {song.bpm ? ` · ${song.bpm} BPM` : ""}
            {song.keyScale ? ` · ${song.keyScale}` : ""}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              data-testid="song-play"
              onClick={() => (isCurrent ? toggle() : load({
                id: song.id,
                title: song.title,
                artSeed: song.artSeed,
                audioPath: song.audioPath,
                durationS: song.durationS,
              }, true))}
            >
              {isCurrent && isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
              {isCurrent && isPlaying ? "Pause" : "Play"}
            </Button>
            <a href={`/api/songs/${song.id}/download?format=wav`} download>
              <Button variant="outline" data-testid="download-wav" title="Full quality — best for editing and mixing">
                <Download className="size-4" /> WAV
              </Button>
            </a>
            <a href={`/api/songs/${song.id}/download?format=mp3`} download>
              <Button variant="outline" data-testid="download-mp3" title="Smaller file — best for sharing">
                <Download className="size-4" /> MP3
              </Button>
            </a>
            <InfoTip label="About download formats">
              WAV is full quality and large — use it for editing and mixing. MP3 is much smaller and plays
              everywhere — use it for sharing.
            </InfoTip>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Waveform
          song={{
            id: song.id,
            title: song.title,
            artSeed: song.artSeed,
            audioPath: song.audioPath,
            durationS: song.durationS,
          }}
        />
        {current && !isCurrent ? (
          <p className="text-xs text-muted-foreground" data-testid="other-song-playing">
            {isPlaying ? "Now playing" : "In the player"}: {current.title}. Press Play, or click the
            waveform, to switch to this song.
          </p>
        ) : null}
      </div>

      <div className="flex items-center gap-4">
        <Label className="shrink-0 text-sm">Playback speed</Label>
        <Select
          value={String(playbackRate)}
          onValueChange={(v) => setRate(Number(v))}
        >
          <SelectTrigger className="w-28" aria-label="Playback speed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SPEEDS.map((s) => (
              <SelectItem key={s} value={String(s)}>
                {s}×
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <section className="grid gap-4 ws-surface rounded-xl border bg-card p-4">
        <div>
          <h2 className="font-medium">Song details</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Notes about this song for your own reference. Changing them does not change the audio.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="title">Title</Label>
              {writerAvailable ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="suggest-titles"
                  disabled={titlesMutation.isPending}
                  onClick={() => titlesMutation.mutate()}
                >
                  <Sparkles className="size-4" aria-hidden />
                  {titlesMutation.isPending ? "Thinking…" : "Suggest titles"}
                </Button>
              ) : null}
            </div>
            <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} />
            {titleIdeas.length > 0 ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested titles" data-testid="title-ideas">
                {titleIdeas.map((idea) => (
                  <Button key={idea} variant="secondary" size="sm" onClick={() => setTitle(idea)}>
                    {idea}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bpm">Tempo (BPM)</Label>
            <Input id="bpm" type="number" inputMode="numeric" value={bpm} onChange={(e) => setBpm(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="key">Key</Label>
            <Input id="key" value={keyScale} onChange={(e) => setKeyScale(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="time">Time signature</Label>
            <Select value={timeSig || "none"} onValueChange={(v) => setTimeSig(v === "none" ? "" : v)}>
              <SelectTrigger id="time"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">—</SelectItem>
                {TIME_SIGNATURES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="lyrics">Lyrics</Label>
          <Textarea
            id="lyrics"
            data-testid="song-lyrics"
            value={lyrics}
            onChange={(e) => setLyrics(e.target.value)}
            rows={8}
            className="font-mono text-sm"
          />
          {song.lrc ? (
            <p className="text-xs text-muted-foreground">Timed lyrics are saved with this song.</p>
          ) : null}
        </div>
        <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
          Save changes
        </Button>
      </section>

      <section className="ws-surface rounded-xl border bg-card p-4" data-testid="stems-section">
        <h2 className="font-medium">Stems</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Split this song into four separate tracks — vocals, drums, bass and everything else — to remix
          it or bring the parts into your music software. Takes a few minutes.
        </p>
        {stemsJob ? <JobProgress job={stemsJob} label="stems" /> : null}
        {stemsReady ? (
          <div className="mt-4 flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {song.stems!.map((stem) => (
                <div key={stem.id} className="flex items-center justify-between rounded-lg border px-3 py-2">
                  <span className="capitalize text-sm">{stem.stemName}</span>
                  <audio controls preload="none" src={`/api/audio/${stem.path}`} className="h-8 max-w-[200px]" />
                </div>
              ))}
            </div>
            <a href={`/api/songs/${song.id}/stems/download`} download>
              <Button variant="outline" data-testid="download-stems-zip">
                <Download className="size-4" /> Download all four stems
              </Button>
            </a>
          </div>
        ) : (
          <Button
            className="mt-4"
            data-testid="generate-stems"
            onClick={() => stemsMutation.mutate()}
            disabled={stemsMutation.isPending || !!stemsJob}
          >
            {stemsJob ? "Splitting…" : "Split into stems"}
          </Button>
        )}
      </section>

      <section className="ws-surface rounded-xl border bg-card p-4" data-testid="midi-section">
        <h2 className="font-medium">MIDI</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Turn the audio into notes you can open in your music software and play with any instrument. The
          notes are a good starting point rather than a perfect score — a single stem (bass or vocals) comes
          out cleaner than the full song.
        </p>
        {midiJob ? (
          <JobProgress
            job={midiJob}
            label="midi"
          />
        ) : null}
        {midiJob?.midiSource && midiJob.midiSource !== midiSource ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Working on the <span className="capitalize">{midiJob.midiSource === "master" ? "full song" : midiJob.midiSource}</span>…
          </p>
        ) : null}
        {(song.midi?.length ?? 0) > 0 ? (
          <ul className="mt-4 flex flex-col gap-2">
            {song.midi!.map((m: MidiView) => (
              <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                <div className="min-w-0">
                  <span className="capitalize text-sm">{m.source === "master" ? "Full song" : m.source}</span>
                </div>
                <a href={`/api/audio/${m.path}`} download>
                  <Button variant="outline" size="sm" data-testid={`download-midi-${m.source}`}>
                    <Download className="size-4" /> MIDI
                  </Button>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Select value={midiSource} onValueChange={(v) => setMidiSource(v as MidiSource)}>
            <SelectTrigger className="w-36" aria-label="Which part to turn into MIDI" data-testid="midi-source-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {midiSourceOptions.map((s) => (
                <SelectItem key={s} value={s}>
                  {s === "master" ? "Full song" : s.charAt(0).toUpperCase() + s.slice(1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            data-testid="generate-midi"
            onClick={() => midiMutation.mutate(midiSource)}
            disabled={midiMutation.isPending || !!midiJob}
          >
            {midiJob && midiJob.midiSource === midiSource
              ? "Working…"
              : midiJob
                ? "Busy with another part…"
                : midiBySource.get(midiSource)
                  ? "Export MIDI again"
                  : "Export MIDI"}
          </Button>
          {!stemsReady ? (
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              Split the song into stems first to export one part at a time.
            </p>
          ) : null}
        </div>
      </section>

      <div className="flex items-center justify-between border-t pt-6">
        <Link href="/library" className="text-sm text-muted-foreground hover:text-foreground">
          ← Back to Library
        </Link>
        <Button
          variant="destructive"
          size="sm"
          data-testid="delete-song"
          onClick={() => {
            if (window.confirm(`Delete “${song.title}” and its stems and MIDI? This cannot be undone.`)) {
              deleteMutation.mutate();
            }
          }}
        >
          <Trash2 className="size-4" /> Delete song
        </Button>
      </div>
    </div>
  );
}
