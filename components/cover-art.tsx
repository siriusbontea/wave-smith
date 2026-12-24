/**
 * components/cover-art.tsx — renders a song's generated cover as inline SVG.
 *
 * Deterministic: the same art_seed always draws the same picture for a given
 * style (lib/art/cover.ts holds the seeded maths). The STYLE comes from the
 * active look (lib/theme/store.ts → look.art), so the Look & Feel lab can
 * switch every cover in the app at once; pass `style` to pin one explicitly.
 *
 * Client component because it reads the look store. Covers are only ever
 * rendered from client-fetched song data, so nothing is lost to SSR.
 */
"use client";

import { useId } from "react";
import { coverArt, coverBars, coverMesh, coverRings } from "@/lib/art/cover";
import type { ArtStyle } from "@/lib/theme/look";
import { useLook } from "@/lib/theme/store";

export function CoverArt({
  seed,
  className,
  style,
}: {
  seed: string;
  className?: string;
  style?: ArtStyle;
}) {
  const lookStyle = useLook((s) => s.look.art);
  const active = style ?? lookStyle;
  // Unique per instance: the same song can be on screen twice (card + player)
  // and SVG gradient ids are document-global.
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      aria-hidden="true"
    >
      {active === "mesh" ? (
        <Mesh seed={seed} uid={uid} />
      ) : active === "rings" ? (
        <Rings seed={seed} uid={uid} />
      ) : active === "bars" ? (
        <Bars seed={seed} uid={uid} />
      ) : (
        <Shapes seed={seed} uid={uid} />
      )}
    </svg>
  );
}

interface StyleProps {
  seed: string;
  uid: string;
}

/** The original style: a gradient with a few translucent geometric shapes. */
function Shapes({ seed, uid }: StyleProps) {
  const art = coverArt(seed);
  const gradId = `cover-${uid}`;
  const rad = (art.angle * Math.PI) / 180;
  const x2 = 50 + 50 * Math.cos(rad);
  const y2 = 50 + 50 * Math.sin(rad);
  return (
    <>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2={`${x2}%`} y2={`${y2}%`}>
          {art.stops.map((stop, i) => (
            <stop key={i} offset={`${(i / (art.stops.length - 1)) * 100}%`} stopColor={stop} />
          ))}
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${gradId})`} />
      {art.shapes.map((s, i) =>
        s.kind === "circle" ? (
          <circle key={i} cx={s.x} cy={s.y} r={s.size / 2} fill={`hsl(${s.hue} 70% 70%)`} opacity={s.opacity} />
        ) : (
          <rect
            key={i}
            x={s.x}
            y={s.y}
            width={s.size}
            height={s.size}
            transform={`rotate(${s.rotate} ${s.x + s.size / 2} ${s.y + s.size / 2})`}
            fill={`hsl(${s.hue} 70% 70%)`}
            opacity={s.opacity}
          />
        ),
      )}
    </>
  );
}

function Mesh({ seed, uid }: StyleProps) {
  const art = coverMesh(seed);
  return (
    <>
      <defs>
        {art.blobs.map((b, i) => (
          <radialGradient key={i} id={`cover-${uid}-${i}`}>
            <stop offset="0%" stopColor={`hsl(${b.hue} 85% ${b.light}%)`} stopOpacity="0.95" />
            <stop offset="100%" stopColor={`hsl(${b.hue} 85% ${b.light}%)`} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      <rect width="100" height="100" fill={art.background} />
      {art.blobs.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r={b.r} fill={`url(#cover-${uid}-${i})`} />
      ))}
    </>
  );
}

function Rings({ seed, uid }: StyleProps) {
  const art = coverRings(seed);
  const gradId = `cover-${uid}`;
  return (
    <>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={art.background[0]} />
          <stop offset="100%" stopColor={art.background[1]} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${gradId})`} />
      {art.rings.map((ring, i) => (
        <circle
          key={i}
          cx={art.cx}
          cy={art.cy}
          r={ring.r}
          fill="none"
          stroke={`hsl(${ring.hue} 75% 68%)`}
          strokeWidth={ring.width}
          opacity={ring.opacity}
        />
      ))}
      <circle cx={art.cx} cy={art.cy} r="7" fill={art.label} />
      <circle cx={art.cx} cy={art.cy} r="1.6" fill={art.background[1]} />
    </>
  );
}

function Bars({ seed, uid }: StyleProps) {
  const art = coverBars(seed);
  const bgId = `cover-${uid}-bg`;
  const barId = `cover-${uid}-bar`;
  const count = art.heights.length;
  const gap = 2;
  const width = (100 - 16 - gap * (count - 1)) / count;
  return (
    <>
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={art.background[0]} />
          <stop offset="100%" stopColor={art.background[1]} />
        </linearGradient>
        {/* userSpaceOnUse: one sweep across the whole row, not per bar. */}
        <linearGradient id={barId} gradientUnits="userSpaceOnUse" x1="8" y1="0" x2="92" y2="0">
          <stop offset="0%" stopColor={art.colors[0]} />
          <stop offset="100%" stopColor={art.colors[1]} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${bgId})`} />
      <g fill={`url(#${barId})`}>
        {art.heights.map((h, i) => {
          const height = h * 84;
          return (
            <rect
              key={i}
              x={8 + i * (width + gap)}
              y={50 - height / 2}
              width={width}
              height={height}
              rx={width / 2}
            />
          );
        })}
      </g>
    </>
  );
}
