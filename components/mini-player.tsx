/**
 * components/mini-player.tsx — the persistent bottom bar (spec §9.5).
 * Spotify-style: art, title, play/pause, seek, elapsed/total. Lives in the
 * root layout so it persists across navigation, powered by the single global
 * audio element (lib/audio/store.ts). Hidden until something is loaded.
 * On a phone the seek bar has its own line. The title gives way to the play
 * button beside it (12 spacing units: the button and one gap), so a long title
 * is cut short on screen and stays whole for a screen reader. In a wider window
 * the seek bar shares the line, and wraps to its own when the title is long.
 * Its height is kept in --ws-player-height for the messages in the corner
 * (components/providers.tsx), which would otherwise cover the play button.
 */
"use client";

import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { CoverArt } from "@/components/cover-art";
import { Slider } from "@/components/ui/slider";
import { usePlayer } from "@/lib/audio/store";
import { formatTime } from "@/lib/format";

export function MiniPlayer() {
  const { current, isPlaying, currentTime, duration, toggle, seek } = usePlayer();
  const bar = useRef<HTMLDivElement>(null);
  const shown = current !== null;
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement.style;
    // Up to the bottom of the window: a floating player has a gap under it.
    const measure = () => {
      const gap = parseFloat(getComputedStyle(el).marginBottom) || 0;
      root.setProperty("--ws-player-height", `${el.offsetHeight + gap}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeProperty("--ws-player-height");
    };
  }, [shown]);
  if (!current) return null;

  const total = duration || current.durationS || 0;

  return (
    <div
      ref={bar}
      data-testid="mini-player"
      className="ws-player sticky bottom-0 z-20 flex flex-wrap items-center gap-3 border-t bg-card/95 px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
    >
      <Link href={`/library/${current.id}`} className="flex min-w-0 items-center gap-3 max-sm:max-w-[calc(100%-(--spacing(12)))]">
        <CoverArt seed={current.artSeed} className="size-11 shrink-0 rounded" />
        <span className="truncate text-sm font-medium" title={current.title}>{current.title}</span>
      </Link>

      <button
        type="button"
        onClick={toggle}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
      >
        {isPlaying ? <Pause className="size-4" /> : <Play className="size-4 translate-x-0.5" />}
      </button>

      <div className="flex min-w-40 flex-1 basis-full items-center gap-2 text-xs tabular-nums text-muted-foreground sm:basis-auto">
        <span>{formatTime(currentTime)}</span>
        <Slider
          aria-label="Seek"
          value={[total ? (currentTime / total) * 100 : 0]}
          max={100}
          step={0.1}
          onValueChange={([v]) => seek(((v ?? 0) / 100) * total)}
          className="ws-seek min-w-24 flex-1"
        />
        <span>{formatTime(total)}</span>
      </div>
    </div>
  );
}
