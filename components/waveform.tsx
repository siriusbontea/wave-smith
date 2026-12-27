/**
 * components/waveform.tsx — full waveform for the song view (spec §9.3).
 * wavesurfer v7 in MediaElement mode attaches to the single global
 * HTMLAudioElement (lib/audio/store.ts) so the mini-player and waveform
 * never double-play.
 *
 * While another song is in the player, this one is only a picture: wavesurfer
 * gets decoded peaks and nothing it could play, and a click hands this song over
 * to the player at that place.
 */
"use client";

import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import { playerAudio, usePlayer, type PlayerSong } from "@/lib/audio/store";
import { useLook } from "@/lib/theme/store";

/** Enough to draw, never played. 8 kHz is the rate wavesurfer itself decodes at. */
async function decodeToDraw(url: string, signal: AbortSignal): Promise<{ peaks: Float32Array; duration: number }> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`The audio file could not be read (${res.status}).`);
  const bytes = await res.arrayBuffer();
  const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  return { peaks: decoded.getChannelData(0), duration: decoded.duration };
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

export function Waveform({ song }: { song: PlayerSong }) {
  const { id: songId, audioPath } = song;
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  /** The file this waveform has already asked for. */
  const drawnRef = useRef("");
  const current = usePlayer((s) => s.current);
  const pictureOnly = current !== null && current.id !== songId;
  const songRef = useRef(song);
  useEffect(() => {
    songRef.current = song;
  }, [song]);

  useEffect(() => {
    const el = containerRef.current;
    const media = pictureOnly ? null : playerAudio();
    if (!el || (!media && !pictureOnly)) return;

    // Theme tokens are oklch() values. hsl(var(--token)) never resolved, so the
    // wave was invisible. Canvas fillStyle accepts the computed oklch string.
    const colors = () => {
      const style = getComputedStyle(document.documentElement);
      return {
        waveColor: style.getPropertyValue("--muted-foreground").trim(),
        progressColor: style.getPropertyValue("--primary").trim(),
        cursorColor: style.getPropertyValue("--foreground").trim(),
      };
    };
    const ws = WaveSurfer.create({
      container: el,
      ...(media ? { media } : {}),
      height: 96,
      ...colors(),
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      interact: true,
    });
    wsRef.current = ws;
    drawnRef.current = media?.src ?? ""; // wavesurfer draws what the element holds
    const abort = new AbortController();
    if (pictureOnly) {
      void decodeToDraw(`/api/audio/${audioPath}`, abort.signal)
        .then(({ peaks, duration }) => (abort.signal.aborted ? undefined : ws.load("", [peaks], duration)))
        .catch((err: unknown) => {
          if (!isAbort(err)) console.warn("[waveform] picture failed", err);
        });
      ws.on("interaction", (seconds) => {
        const player = usePlayer.getState();
        player.load(songRef.current, true);
        player.seek(seconds);
      });
    }
    const recolor = () => ws.setOptions(colors());
    const theme = new MutationObserver(recolor);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const unsubscribeLook = useLook.subscribe(recolor);

    return () => {
      abort.abort();
      theme.disconnect();
      unsubscribeLook();
      ws.destroy();
      wsRef.current = null;
    };
  }, [pictureOnly, songId, audioPath]);

  // Re-bind when a different song loads into the shared element.
  useEffect(() => {
    const ws = wsRef.current;
    const media = playerAudio();
    if (!ws || !media || current?.id !== songId || !current.audioPath) return;
    // media.src is absolute, so wavesurfer sees the element already holds this
    // file and leaves playback alone.
    const src = media.src;
    if (drawnRef.current === src) return;
    drawnRef.current = src;
    void ws.load(src).catch((err: unknown) => {
      // wavesurfer aborts an in-flight peak fetch when load() is called again.
      if (!isAbort(err)) console.warn("[waveform] load failed", err);
    });
  }, [current?.id, songId, current?.audioPath]);

  return (
    <div
      ref={containerRef}
      data-testid="waveform"
      role="img"
      className="w-full rounded-lg border bg-card/50 px-2 py-3"
      aria-label="Waveform"
    />
  );
}
