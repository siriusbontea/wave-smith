/**
 * components/waveform.tsx — full waveform for the song view (spec §9.3).
 *
 * Two modes, chosen by whether this song is the one in the player:
 *
 *   bound   — this song IS in the player. wavesurfer v7 runs in MediaElement
 *             mode on the single global HTMLAudioElement (lib/audio/store.ts),
 *             so the waveform and the mini-player are the same playback and
 *             can never double-play.
 *   preview — another song is in the player (and may be playing). The page
 *             must not take the player over just because it was opened, so
 *             the audio file is decoded to a picture only: wavesurfer gets
 *             ready-made peaks and no audio source, which leaves it with
 *             nothing it could play. Clicking the picture is the explicit
 *             "switch to this song" action and hands over to the player.
 *
 * Colours: wavesurfer paints on a <canvas>, and a canvas cannot resolve CSS
 * variables — the previous "hsl(var(--primary))" strings were silently
 * rejected, which drew the waveform in the canvas default (black, invisible
 * on the dark background). We therefore read the look's tokens from the live
 * document, flatten each to a plain rgba() string, and re-apply whenever the
 * look or the light/dark mode changes.
 */
"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import { ensurePlayerAudio, usePlayer, type PlayerSong } from "@/lib/audio/store";
import { useLook } from "@/lib/theme/store";

/** Resolve a CSS custom property to an rgba() string a canvas accepts, by
 *  letting the browser paint it onto a 1×1 canvas and reading the pixel back
 *  (works for any CSS colour syntax, including oklch()). */
function tokenColor(name: string, alpha = 1): string | null {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!raw) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${(((a ?? 255) / 255) * alpha).toFixed(3)})`;
}

function waveColors() {
  return {
    waveColor: tokenColor("--muted-foreground", 0.45) ?? "rgba(160, 160, 160, 0.45)",
    progressColor: tokenColor("--primary") ?? "rgb(235, 235, 235)",
    cursorColor: tokenColor("--foreground") ?? "rgb(250, 250, 250)",
  };
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** Decode an audio file to one channel of low-rate samples — enough to draw,
 *  never played. 8 kHz is the rate wavesurfer itself decodes at for display. */
async function decodeForDisplay(
  url: string,
  signal: AbortSignal,
): Promise<{ peaks: Float32Array; duration: number }> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Audio request failed (${res.status})`);
  const bytes = await res.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: 8000 });
  try {
    const decoded = await ctx.decodeAudioData(bytes);
    return { peaks: decoded.getChannelData(0), duration: decoded.duration };
  } finally {
    void ctx.close();
  }
}

export function Waveform({ song }: { song: PlayerSong }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const bound = usePlayer((s) => s.current?.id === song.id);
  const look = useLook((s) => s.look);
  const { resolvedTheme } = useTheme();

  // The song object is rebuilt by the parent on every render; the effect below
  // must only re-run when the song itself changes, so it reads the latest copy
  // from a ref when the user clicks the preview.
  const songRef = useRef(song);
  useEffect(() => {
    songRef.current = song;
  }, [song]);

  const { id, audioPath } = song;
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Bound mode needs the shared element; it is created on demand because the
    // waveform can mount before anything has been loaded into the player.
    const media = bound ? ensurePlayerAudio() : null;
    if (bound && !media) return;

    const ws = WaveSurfer.create({
      container: el,
      ...(media ? { media } : {}),
      height: 96,
      ...waveColors(),
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      interact: true,
    });
    wsRef.current = ws;

    // Absolute on purpose: wavesurfer leaves the element alone when the URL
    // equals the element's current source, and the element reports its source
    // as an absolute URL. A relative one looked "different", so wavesurfer
    // re-pointed the shared element and restarted a song that was playing.
    const url = new URL(`/api/audio/${audioPath}`, window.location.href).href;
    const abort = new AbortController();

    if (bound) {
      void ws.load(url).catch((err: unknown) => {
        // wavesurfer aborts an in-flight fetch when it is destroyed or reloaded.
        if (!isAbort(err)) console.warn("[waveform] load failed", err);
      });
    } else {
      void decodeForDisplay(url, abort.signal)
        .then(({ peaks, duration }) => {
          if (abort.signal.aborted) return;
          // No URL: wavesurfer draws the peaks and is given nothing to play.
          return ws.load("", [peaks], duration);
        })
        .catch((err: unknown) => {
          if (!isAbort(err)) console.warn("[waveform] preview failed", err);
        });
      ws.on("interaction", (time) => {
        const player = usePlayer.getState();
        player.load(songRef.current, true);
        player.seek(time);
      });
    }

    return () => {
      abort.abort();
      ws.destroy();
      wsRef.current = null;
    };
  }, [bound, id, audioPath]);

  // Recolour when the look or the mode changes. Deferred one frame so the
  // document's CSS variables have been rewritten before we read them.
  useEffect(() => {
    const frame = requestAnimationFrame(() => wsRef.current?.setOptions(waveColors()));
    return () => cancelAnimationFrame(frame);
  }, [look, resolvedTheme]);

  return (
    <div
      ref={containerRef}
      data-testid="waveform"
      data-mode={bound ? "bound" : "preview"}
      className="ws-surface w-full rounded-lg border bg-card/50 px-2 py-3"
      aria-label="Waveform"
    />
  );
}
