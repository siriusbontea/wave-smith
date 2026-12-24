/**
 * components/guide/shot.tsx — one picture in the Guide.
 *
 * scripts/guide-shots.mjs takes the pictures and writes their sizes to
 * public/guide/manifest.json. The size keeps the place free while a picture
 * loads. The name is checked against the manifest by the type check, so a page
 * cannot use a picture that was never taken.
 */
import { Enlarge } from "@/components/guide/enlarge";
import manifest from "@/public/guide/manifest.json";

export type ShotName = keyof typeof manifest;

export function Shot({ name, alt, children }: { name: ShotName; alt: string; children?: string }) {
  // Taken at double density, so half the pixels is the real size on screen.
  const width = Math.round(manifest[name].width / 2);
  const height = Math.round(manifest[name].height / 2);
  const src = `/guide/${name}.png`;
  return (
    <figure className="flex flex-col gap-2" data-testid="guide-shot">
      <Enlarge src={src} alt={alt} width={width} height={height} />
      {children ? <figcaption className="text-sm text-muted-foreground">{children}</figcaption> : null}
    </figure>
  );
}
