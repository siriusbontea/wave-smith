/**
 * components/guide/shot.tsx — one screenshot in the Guide.
 *
 * Pictures are made by `pnpm guide:shots` (scripts/guide-shots.mjs), which
 * also writes public/guide/manifest.json with each picture's size so the page
 * reserves the right space before the image loads. A picture that has not
 * been shot yet is simply left out — the words still stand on their own.
 */
import Image from "next/image";
import manifest from "@/public/guide/manifest.json";

type Manifest = Record<string, { width: number; height: number } | undefined>;

export function Shot({ name, alt, caption }: { name: string; alt: string; caption?: string }) {
  const size = (manifest as Manifest)[name];
  if (!size) return null;
  return (
    <figure className="my-5">
      <Image
        src={`/guide/${name}.png`}
        alt={alt}
        width={size.width}
        height={size.height}
        // Served as-is from public/: the app runs on this computer, so there
        // is no slow connection to resize for, and the image optimizer's own
        // internal request would be turned away by the local-only guard.
        unoptimized
        className="h-auto w-full rounded-xl border shadow-sm"
      />
      {caption ? <figcaption className="mt-2 text-center text-sm text-muted-foreground">{caption}</figcaption> : null}
    </figure>
  );
}
