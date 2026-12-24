/**
 * components/settings/appearance.tsx — Settings → Appearance.
 *
 * Three choices: light or dark, a look, and that look's accent and background.
 * Looks and colours live in this browser (lib/theme/store.ts), so a phone sets
 * its own. Light or dark is also saved on the computer, through `onModeSaved`.
 *
 * Looks are real radio buttons, so arrow keys and screen readers work as usual.
 */
"use client";

import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { oklchCss, toHex } from "@/lib/theme/color";
import { type Look, LOOKS, lookById, type Mode } from "@/lib/theme/look";
import { buildPalette, type Picks } from "@/lib/theme/palette";
import { useLook } from "@/lib/theme/store";
import { SUGGESTIONS } from "@/lib/theme/suggestions";
import { cn } from "@/lib/utils";

const BARS = [40, 75, 55, 100, 65, 85, 45, 70, 30];

/** A tiny page drawn in the look's own colours, shape and heading font. */
function Preview({ look, mode, picks }: { look: Look; mode: Mode; picks?: Picks }) {
  const { colors, accent2 } = buildPalette(look, mode, picks);
  const { style } = look;
  const accent = oklchCss(colors.primary);
  const fill = style?.cta === "gradient" ? `linear-gradient(120deg in oklab, ${accent}, ${oklchCss(accent2)})` : accent;
  return (
    <span
      aria-hidden="true"
      className="flex h-20 flex-col justify-between overflow-hidden p-2.5"
      style={{ background: oklchCss(colors.background), color: oklchCss(colors.foreground) }}
    >
      <span
        className="truncate text-base leading-tight"
        style={{
          fontFamily: style?.fonts.display ?? "var(--font-sans)",
          fontWeight: style?.heading.weight ?? 600,
          textTransform: style?.heading.caps ? "uppercase" : "none",
        }}
      >
        Song
      </span>
      <span
        className="flex items-center gap-2 p-1.5"
        style={{
          background: oklchCss(colors.card),
          border: `${style?.border ?? 1}px solid ${oklchCss(colors.border)}`,
          borderRadius: `${(style?.radius ?? 0.625) * 0.6}rem`,
        }}
      >
        <span className="flex h-4 flex-1 items-center gap-0.5">
          {BARS.map((height, i) => (
            <span
              key={i}
              className="w-1 rounded-full"
              style={{ height: `${height}%`, background: i < 5 ? accent : oklchCss(colors["muted-foreground"]) }}
            />
          ))}
        </span>
        <span
          className="h-4 w-8"
          style={{
            background: fill,
            borderRadius: style?.buttons === "pill" ? "1rem" : `${(style?.radius ?? 0.625) * 0.5}rem`,
          }}
        />
      </span>
    </span>
  );
}

const COLOR_ROWS = [
  { key: "accent", label: "Accent", hint: "Buttons, progress, and the waveform." },
  { key: "background", label: "Background", hint: "The page and its panels." },
] as const;

function fixedNote(key: keyof Picks, mode: Mode, picked: boolean): string {
  if (key === "accent") {
    const shade = mode === "dark" ? "lighter" : "darker";
    return picked
      ? `The accent you picked is too close to the background, so a ${shade} shade is used.`
      : `This look's accent did not stand out on your background, so a ${shade} shade of it is used.`;
  }
  return mode === "dark"
    ? "That background is too light for dark mode, so a darker shade is used. For a pale page, switch to Light."
    : "That background is too dark for light mode, so a lighter shade is used. For a dark page, switch to Dark.";
}

export function Appearance({ onModeSaved }: { onModeSaved?: (mode: string) => void }) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const { id, picks, saved, choose, pick, reset } = useLook();
  const mode: Mode = resolvedTheme === "light" ? "light" : "dark";
  const look = lookById(id);
  const mine = picks[id]?.[mode] ?? {};
  const { colors, fixed } = buildPalette(look, mode, mine);
  const shown = { accent: colors.primary, background: colors.background };
  const notes = COLOR_ROWS.filter(({ key }) => fixed[key]).map(({ key }) => ({ key, text: fixedNote(key, mode, Boolean(mine[key])) }));

  return (
    <section className="rounded-xl border bg-card p-4" data-testid="appearance-settings">
      <h2 className="font-medium">Appearance</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Looks and colors apply to this browser only. A paired phone keeps its own.
      </p>
      <p className="text-sm font-medium" role="status" data-testid="look-not-saved">
        {saved
          ? null
          : "This browser is not letting Wavesmith save your choice. It will be gone when you reload or close this page."}
      </p>

      <div className="mt-4 flex items-center gap-3">
        <Label htmlFor="theme">Light or dark</Label>
        <Select
          value={theme ?? "dark"}
          onValueChange={(v) => {
            setTheme(v);
            onModeSaved?.(v);
          }}
        >
          <SelectTrigger id="theme" className="w-36" data-testid="theme-select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dark">Dark</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="system">System</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <fieldset className="mt-5">
        <legend className="text-sm font-medium">Look</legend>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {LOOKS.map((option) => (
            <label
              key={option.id}
              className={cn(
                "relative flex cursor-pointer flex-col overflow-hidden rounded-lg border has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                option.id === id && "border-primary ring-1 ring-primary",
              )}
            >
              <input
                type="radio"
                name="look"
                value={option.id}
                checked={option.id === id}
                onChange={() => choose(option.id)}
                aria-describedby={`look-${option.id}`}
                aria-label={option.name}
                data-testid={`look-${option.id}`}
                className="absolute inset-0 size-full cursor-pointer appearance-none outline-none"
              />
              <Preview look={option} mode={mode} picks={picks[option.id]?.[mode]} />
              <span className="flex flex-col gap-0.5 border-t p-2.5">
                <span className="text-sm font-medium">
                  {option.name}
                  {option.id === id ? <span className="text-xs text-muted-foreground"> · In use</span> : null}
                </span>
                <span id={`look-${option.id}`} className="text-xs text-muted-foreground">
                  {option.blurb}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-6">
        <h3 className="text-sm font-medium">Colors</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          For {look.name} in {mode} mode. {mode === "dark" ? "Light" : "Dark"} mode keeps its own.
        </p>
        <div className="mt-3 flex flex-col gap-4">
          {COLOR_ROWS.map(({ key, label, hint }) => (
            <div key={key} className="flex flex-col gap-2" role="group" aria-label={`${label} color`}>
              <div className="flex items-center gap-3">
                <input
                  id={`color-${key}`}
                  type="color"
                  value={mine[key] ?? toHex(shown[key])}
                  onChange={(e) => pick(mode, key, e.target.value)}
                  aria-describedby={`color-${key}-hint`}
                  data-testid={`color-${key}`}
                  className="h-9 w-14 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <div className="min-w-0 flex-1">
                  <Label htmlFor={`color-${key}`}>{label}</Label>
                  <p id={`color-${key}-hint`} className="text-xs text-muted-foreground">
                    {hint}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS[mode][key].map(({ name, hex }) => (
                  <button
                    key={hex}
                    type="button"
                    title={name}
                    aria-label={`${label}: ${name}`}
                    aria-pressed={mine[key] === hex}
                    onClick={() => pick(mode, key, hex)}
                    className="size-7 cursor-pointer rounded-full border border-foreground/40 outline-none focus-visible:ring-3 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-card"
                    style={{ background: hex }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-col gap-1.5 text-sm" role="status" data-testid="color-note">
          {notes.map(({ key, text }) => (
            <p key={key} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 rounded border border-foreground/40"
                style={{ background: oklchCss(shown[key]) }}
              />
              {text}
            </p>
          ))}
        </div>
        <Button
          className="mt-3"
          variant="outline"
          size="sm"
          data-testid="color-reset"
          disabled={!mine.accent && !mine.background}
          onClick={() => reset(mode)}
        >
          Use the look&apos;s own colors
        </Button>
      </div>
    </section>
  );
}
