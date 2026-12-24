/**
 * components/waveform.tsx — full waveform for the song view (spec §9.3).
 * wavesurfer v7 in MediaElement mode attaches to the single global
 * HTMLAudioElement (lib/audio/store.ts) so the mini-player and waveform
 * never double-play.
 */
"use client";

import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import { playerAudio, usePlayer } from "@/lib/audio/store";
import { useLook } from "@/lib/theme/store";

export function Waveform({ songId }: { songId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  /** The file this waveform has already asked for. */
  const drawnRef = useRef("");
  const { current } = usePlayer();

  useEffect(() => {
    const el = containerRef.current;
    const media = playerAudio();
    if (!el || !media) return;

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
      media,
      height: 96,
      ...colors(),
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      interact: true,
    });
    wsRef.current = ws;
    drawnRef.current = media.src; // wavesurfer draws what the element holds
    const recolor = () => ws.setOptions(colors());
    const theme = new MutationObserver(recolor);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const unsubscribeLook = useLook.subscribe(recolor);

    return () => {
      theme.disconnect();
      unsubscribeLook();
      ws.destroy();
      wsRef.current = null;
    };
  }, []);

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
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        console.warn("[waveform] load failed", err);
      }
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
