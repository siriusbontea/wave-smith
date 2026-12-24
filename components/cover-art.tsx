/**
 * components/cover-art.tsx — a song's cover as inline SVG.
 *
 * The seed fixes the picture (lib/art/cover.ts). The chosen look decides which
 * drawing is used and, except for the app's own look, the colours: they stay
 * near the look's accents so a library sits in one palette.
 * Songs are fetched in the browser, so no cover is drawn on the server.
 */
"use client";

import { useTheme } from "next-themes";
import { useId, useMemo } from "react";
import { coverArt, coverBars, coverMesh, coverRings } from "@/lib/art/cover";
import { lookById } from "@/lib/theme/look";
import { type CoverTint, coverTint } from "@/lib/theme/palette";
import { useLook } from "@/lib/theme/store";

interface DrawingProps {
  seed: string;
  tint: CoverTint | null;
  /** Prefix for gradient ids, which are shared by the whole document. */
  uid: string;
}

export function CoverArt({ seed, className }: { seed: string; className?: string }) {
  const id = useLook((s) => s.id);
  const picks = useLook((s) => s.picks);
  const mode = useTheme().resolvedTheme === "light" ? "light" : "dark";
  const look = lookById(id);
  const tint = useMemo(() => coverTint(lookById(id), mode, picks[id]?.[mode]), [id, mode, picks]);
  const uid = `cover-${useId().replace(/\W/g, "")}`;
  const Drawing = DRAWINGS[look.art];
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <Drawing seed={seed} tint={tint} uid={uid} />
    </svg>
  );
}

function Shapes({ seed, tint, uid }: DrawingProps) {
  const art = coverArt(seed, tint);
  const rad = (art.angle * Math.PI) / 180;
  const x2 = 50 + 50 * Math.cos(rad);
  const y2 = 50 + 50 * Math.sin(rad);
  return (
    <>
      <defs>
        <linearGradient id={uid} x1="0" y1="0" x2={`${x2}%`} y2={`${y2}%`}>
          {art.stops.map((stop, i) => (
            <stop key={i} offset={`${(i / (art.stops.length - 1)) * 100}%`} stopColor={stop} />
          ))}
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${uid})`} />
      {art.shapes.map((s, i) =>
        s.kind === "circle" ? (
          <circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={s.size / 2}
            fill={`hsl(${s.hue} ${art.shapeSat}% 70%)`}
            opacity={s.opacity}
          />
        ) : (
          <rect
            key={i}
            x={s.x}
            y={s.y}
            width={s.size}
            height={s.size}
            transform={`rotate(${s.rotate} ${s.x + s.size / 2} ${s.y + s.size / 2})`}
            fill={`hsl(${s.hue} ${art.shapeSat}% 70%)`}
            opacity={s.opacity}
          />
        ),
      )}
    </>
  );
}

function Mesh({ seed, tint, uid }: DrawingProps) {
  const art = coverMesh(seed, tint);
  return (
    <>
      <defs>
        {art.blobs.map((b, i) => (
          <radialGradient key={i} id={`${uid}-${i}`}>
            <stop offset="0%" stopColor={b.color} stopOpacity="0.95" />
            <stop offset="100%" stopColor={b.color} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      <rect width="100" height="100" fill={art.background} />
      {art.blobs.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r={b.r} fill={`url(#${uid}-${i})`} />
      ))}
    </>
  );
}

function Rings({ seed, tint, uid }: DrawingProps) {
  const art = coverRings(seed, tint);
  return (
    <>
      <defs>
        <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={art.background[0]} />
          <stop offset="100%" stopColor={art.background[1]} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${uid})`} />
      {art.rings.map((ring, i) => (
        <circle
          key={i}
          cx={art.cx}
          cy={art.cy}
          r={ring.r}
          fill="none"
          stroke={ring.color}
          strokeWidth={ring.width}
          opacity={ring.opacity}
        />
      ))}
      <circle cx={art.cx} cy={art.cy} r="7" fill={art.label} />
      <circle cx={art.cx} cy={art.cy} r="1.6" fill={art.background[1]} />
    </>
  );
}

function Bars({ seed, tint, uid }: DrawingProps) {
  const art = coverBars(seed, tint);
  const gap = 2;
  const width = (84 - gap * (art.heights.length - 1)) / art.heights.length;
  return (
    <>
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={art.background[0]} />
          <stop offset="100%" stopColor={art.background[1]} />
        </linearGradient>
        {/* userSpaceOnUse: one sweep across the row, not one per bar. */}
        <linearGradient id={`${uid}-bar`} gradientUnits="userSpaceOnUse" x1="8" y1="0" x2="92" y2="0">
          <stop offset="0%" stopColor={art.colors[0]} />
          <stop offset="100%" stopColor={art.colors[1]} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${uid}-bg)`} />
      {art.heights.map((h, i) => (
        <rect
          key={i}
          x={8 + i * (width + gap)}
          y={50 - h * 42}
          width={width}
          height={h * 84}
          rx={width / 2}
          fill={`url(#${uid}-bar)`}
        />
      ))}
    </>
  );
}

const DRAWINGS = { shapes: Shapes, mesh: Mesh, rings: Rings, bars: Bars } as const;
