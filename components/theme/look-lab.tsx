/**
 * components/theme/look-lab.tsx — the Look & Feel lab (design dev panel).
 *
 * A docked panel that edits the live Look (lib/theme/store.ts). Every control
 * writes straight to the store, which rewrites the document's CSS variables,
 * so the whole app restyles as a slider moves. Nothing here is saved to the
 * server: a look lives in this browser until it is exported as JSON, which
 * is how a finished direction gets handed over to become a built-in theme.
 *
 * Sections: directions (presets) → colour → type → shape & spacing →
 * surfaces & buttons → backdrop & motion → cover art → layout → save/share.
 *
 * The panel is styled by app/look.css (.ws-lab*) in px with a fixed palette:
 * it must stay readable while the app around it is being restyled.
 */
"use client";

import { Copy, Download, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { useTheme } from "next-themes";
import { useRef, useState } from "react";
import { contrastRatio, oklchCss, type Oklch } from "@/lib/theme/color";
import { buildPalette, type Palette } from "@/lib/theme/css";
import { FONTS, fontMeta, fontStack, type FontCategory } from "@/lib/theme/fonts-meta";
import {
  ART_STYLES,
  BACKDROPS,
  BUTTON_SHAPES,
  CTA_STYLES,
  HEADING_CASES,
  MODES,
  MOTIONS,
  NAVS,
  PLAYERS,
  PRESETS,
  RANGES,
  SURFACES,
  WIDTHS,
  type Look,
} from "@/lib/theme/look";
import { useLook } from "@/lib/theme/store";

// ── Small control primitives ────────────────────────────────────────────────

function Row({
  label,
  value,
  hint,
  children,
}: {
  label: string;
  value?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ws-lab-row">
      <div className="ws-lab-label">
        <span>{label}</span>
        {value !== undefined && <span className="ws-lab-value">{value}</span>}
      </div>
      {children}
      {hint && <div className="ws-lab-hint">{hint}</div>}
    </div>
  );
}

function Range({
  label,
  path,
  value,
  range,
  format = (v) => String(v),
  hint,
  hue = false,
}: {
  label: string;
  path: string;
  value: number;
  range: { min: number; max: number; step: number };
  format?: (v: number) => string;
  hint?: string;
  /** Draw a rainbow track (for hue sliders). */
  hue?: boolean;
}) {
  const patch = useLook((s) => s.patch);
  return (
    <Row label={label} value={format(value)} hint={hint}>
      {hue && <div className="ws-lab-hue" aria-hidden="true" />}
      <input
        type="range"
        aria-label={label}
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        onChange={(e) => patch(path, Number(e.target.value))}
      />
    </Row>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  names,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  hint?: string;
  /** Friendlier button text per option; defaults to the option itself. */
  names?: Partial<Record<T, string>>;
}) {
  return (
    <Row label={label} hint={hint}>
      <div className="ws-lab-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}>
            {names?.[o] ?? o.charAt(0).toUpperCase() + o.slice(1)}
          </button>
        ))}
      </div>
    </Row>
  );
}

const CATEGORY_LABEL: Record<FontCategory, string> = {
  sans: "Sans",
  display: "Display",
  serif: "Serif",
  mono: "Mono",
};

function FontSelect({
  label,
  path,
  value,
  categories,
  sample,
  hint,
}: {
  label: string;
  path: string;
  value: string;
  categories: readonly FontCategory[];
  sample: string;
  hint?: string;
}) {
  const patch = useLook((s) => s.patch);
  return (
    <Row label={label} hint={hint}>
      <select aria-label={label} value={value} onChange={(e) => patch(path, e.target.value)}>
        {categories.map((cat) => (
          <optgroup key={cat} label={CATEGORY_LABEL[cat]}>
            {FONTS.filter((f) => f.category === cat).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="ws-lab-fontpreview" style={{ fontFamily: fontStack(value) }}>
        {sample}
      </div>
    </Row>
  );
}

// ── Read-outs ───────────────────────────────────────────────────────────────

/** Borders in dark mode are translucent; flatten onto the background so the
 *  contrast maths has an opaque colour to work with. */
function opaque(color: Oklch): Oklch {
  return { l: color.l, c: color.c, h: color.h };
}

function ContrastChecks({ palette }: { palette: Palette }) {
  // Thresholds from WCAG 2.2: 4.5:1 for body text (SC 1.4.3), 3:1 for
  // large text and for meaningful graphics such as the progress bar (1.4.11).
  const checks: Array<{ label: string; ratio: number; need: number }> = [
    { label: "Text on background", ratio: contrastRatio(palette.foreground, palette.background), need: 4.5 },
    {
      label: "Secondary text on background",
      ratio: contrastRatio(opaque(palette.mutedForeground), palette.background),
      need: 4.5,
    },
    {
      label: "Secondary text on a card",
      ratio: contrastRatio(opaque(palette.mutedForeground), palette.card),
      need: 4.5,
    },
    {
      label: "Button label on accent",
      ratio: contrastRatio(palette.primaryForeground, palette.primary),
      need: 4.5,
    },
    { label: "Accent on background", ratio: contrastRatio(palette.primary, palette.background), need: 3 },
  ];
  return (
    <div className="ws-lab-checks">
      {checks.map((c) => {
        const ok = c.ratio >= c.need;
        return (
          <div key={c.label} className="ws-lab-check">
            <span>{c.label}</span>
            <em data-ok={ok} title={`Needs at least ${c.need}:1`}>
              {c.ratio.toFixed(1)}:1 {ok ? "pass" : "low"}
            </em>
          </div>
        );
      })}
    </div>
  );
}

function PresetSwatch({ look }: { look: Look }) {
  const mode = look.mode === "light" ? "light" : "dark";
  const p = buildPalette(look, mode);
  return (
    <div
      className="ws-lab-swatch"
      style={{ background: oklchCss(p.background), border: `1px solid ${oklchCss(opaque(p.muted))}` }}
    >
      <b
        style={{
          color: oklchCss(p.foreground),
          fontFamily: fontStack(look.type.display),
          fontWeight: look.type.headingWeight,
          textTransform: look.type.headingCase,
        }}
      >
        Aa
      </b>
      <i
        style={{
          borderRadius: look.shape.buttons === "pill" ? 999 : look.shape.radius * 10,
          background:
            look.cta === "gradient"
              ? `linear-gradient(120deg, ${oklchCss(p.primary)}, ${oklchCss(p.accent2)})`
              : oklchCss(p.primary),
        }}
      />
    </div>
  );
}

// ── The panel ───────────────────────────────────────────────────────────────

const pct = (v: number) => `${Math.round(v * 100)}%`;
const deg = (v: number) => `${Math.round(v)}°`;

export function LookLab() {
  const look = useLook((s) => s.look);
  const basePresetId = useLook((s) => s.basePresetId);
  const saved = useLook((s) => s.saved);
  const patch = useLook((s) => s.patch);
  const setLook = useLook((s) => s.setLook);
  const applyPreset = useLook((s) => s.applyPreset);
  const resetToBase = useLook((s) => s.resetToBase);
  const saveAs = useLook((s) => s.saveAs);
  const removeSaved = useLook((s) => s.removeSaved);
  const importJson = useLook((s) => s.importJson);
  const setLabOpen = useLook((s) => s.setLabOpen);

  const { theme, resolvedTheme, setTheme } = useTheme();
  const activeMode: "dark" | "light" = resolvedTheme === "light" ? "light" : "dark";
  const palette = buildPalette(look, activeMode);

  const [saveName, setSaveName] = useState("");
  const [pasted, setPasted] = useState("");
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const json = JSON.stringify(look, null, 2);
  const displayMeta = fontMeta(look.type.display);

  function say(text: string, error = false) {
    setNote({ text, error });
  }

  async function copyJson() {
    try {
      await navigator.clipboard.writeText(json);
      say("Copied this look to the clipboard.");
    } catch {
      say("Couldn't reach the clipboard — use Download instead.", true);
    }
  }

  function downloadJson() {
    const slug = look.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "look";
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `wavesmith-look-${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function runImport(text: string) {
    const error = importJson(text);
    if (error) say(error, true);
    else {
      say("Imported.");
      setPasted("");
    }
  }

  return (
    <aside className="ws-lab" aria-label="Look and feel lab" data-testid="look-lab">
      <div className="ws-lab-head">
        <div>
          <h2>Look &amp; Feel lab</h2>
          <p>
            Editing “{look.name}” · {activeMode} mode
          </p>
        </div>
        <div className="ws-lab-actions">
          <button
            type="button"
            className="ws-lab-btn"
            data-kind="icon"
            title="Undo all changes — back to the direction you started from"
            aria-label="Reset to starting direction"
            onClick={resetToBase}
          >
            <RotateCcw />
          </button>
          <button
            type="button"
            className="ws-lab-btn"
            data-kind="icon"
            title="Close the lab (Ctrl/⌘ + Shift + L)"
            aria-label="Close the lab"
            onClick={() => setLabOpen(false)}
          >
            <X />
          </button>
        </div>
      </div>

      <div className="ws-lab-body">
        <details open>
          <summary>Directions</summary>
          <div className="ws-lab-section">
            <div className="ws-lab-hint">
              Pick a starting direction, then fine-tune anything below. Each one also switches to
              the mode it was designed for.
            </div>
            <div className="ws-lab-presets">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ws-lab-preset"
                  aria-pressed={basePresetId === p.id}
                  data-testid={`look-preset-${p.id}`}
                  onClick={() => {
                    applyPreset(p.id);
                    setTheme(p.look.mode);
                  }}
                >
                  <PresetSwatch look={p.look} />
                  <span>{p.look.name}</span>
                  <small>{p.blurb}</small>
                </button>
              ))}
            </div>
            <Segmented
              label="Mode"
              value={(theme as (typeof MODES)[number]) ?? "dark"}
              options={MODES}
              onChange={(m) => {
                setTheme(m);
                patch("mode", m);
              }}
              hint="Every look works in both. Tune each mode's colours separately below."
            />
          </div>
        </details>

        <details open>
          <summary>Colour</summary>
          <div className="ws-lab-section">
            <Range label="Accent hue" path="color.accentHue" value={look.color.accentHue} range={RANGES.accentHue} format={deg} hue
              hint="The brand colour: buttons, progress, the waveform, focus rings." />
            <Range label="Accent vividness" path="color.accentChroma" value={look.color.accentChroma} range={RANGES.accentChroma} format={(v) => v.toFixed(3)}
              hint="0 is grey. Very vivid colours can't be shown on every screen." />
            {activeMode === "dark" ? (
              <Range label="Accent brightness (dark mode)" path="color.accentLightDark" value={look.color.accentLightDark} range={RANGES.accentLightDark} format={pct} />
            ) : (
              <Range label="Accent brightness (light mode)" path="color.accentLightLight" value={look.color.accentLightLight} range={RANGES.accentLightLight} format={pct} />
            )}
            <Range label="Second hue" path="color.accent2Hue" value={look.color.accent2Hue} range={RANGES.accent2Hue} format={deg} hue
              hint="Paired with the accent in gradients, glow and backdrops." />
            <Range label="Grey tint hue" path="color.neutralHue" value={look.color.neutralHue} range={RANGES.neutralHue} format={deg} hue />
            <Range label="Grey tint amount" path="color.neutralChroma" value={look.color.neutralChroma} range={RANGES.neutralChroma} format={(v) => v.toFixed(3)}
              hint="Tints backgrounds, cards and borders. 0 is pure neutral grey." />
            {activeMode === "dark" ? (
              <Range label="Background depth (dark mode)" path="color.depth" value={look.color.depth} range={RANGES.depth} format={pct}
                hint="Lower is closer to pure black." />
            ) : (
              <Range label="Paper tone (light mode)" path="color.paper" value={look.color.paper} range={RANGES.paper} format={pct}
                hint="100% is pure white; lower gives an off-white page." />
            )}
            <Range label="Contrast" path="color.contrast" value={look.color.contrast} range={RANGES.contrast} format={(v) => `${v.toFixed(2)}×`}
              hint="Strength of secondary text and borders." />
            <Row label="Readability check" hint="Estimated contrast for the mode you're viewing.">
              <ContrastChecks palette={palette} />
            </Row>
          </div>
        </details>

        <details>
          <summary>Type</summary>
          <div className="ws-lab-section">
            <FontSelect label="Heading font" path="type.display" value={look.type.display}
              categories={["display", "sans", "serif"]} sample="What do you want to hear?" />
            <FontSelect label="Body font" path="type.body" value={look.type.body}
              categories={["sans", "serif", "display"]} sample="Describe the song you want" />
            <FontSelect label="Lyrics & numbers font" path="type.mono" value={look.type.mono}
              categories={["mono"]} sample="[verse] 0:42 / 3:15" />
            <Range label="Interface size" path="type.scale" value={look.type.scale} range={RANGES.scale} format={pct}
              hint="Scales all text and controls together." />
            <Range label="Heading weight" path="type.headingWeight" value={look.type.headingWeight} range={RANGES.headingWeight}
              hint={
                displayMeta && displayMeta.minWeight === displayMeta.maxWeight
                  ? `${displayMeta.label} only comes in one weight.`
                  : displayMeta
                    ? `${displayMeta.label} supports ${displayMeta.minWeight}–${displayMeta.maxWeight}.`
                    : undefined
              } />
            <Range label="Heading letter-spacing" path="type.headingTracking" value={look.type.headingTracking} range={RANGES.headingTracking} format={(v) => `${v.toFixed(3)}em`} />
            <Segmented label="Heading case" value={look.type.headingCase} options={HEADING_CASES}
              onChange={(v) => patch("type.headingCase", v)} names={{ none: "As typed", uppercase: "UPPERCASE" }} />
            <Range label="Line spacing" path="type.leading" value={look.type.leading} range={RANGES.leading} format={(v) => v.toFixed(2)} />
          </div>
        </details>

        <details>
          <summary>Shape &amp; spacing</summary>
          <div className="ws-lab-section">
            <Range label="Corner roundness" path="shape.radius" value={look.shape.radius} range={RANGES.radius} format={(v) => `${v.toFixed(2)}rem`} />
            <Range label="Border thickness" path="shape.border" value={look.shape.border} range={RANGES.border} format={(v) => `${v}px`} />
            <Segmented label="Button shape" value={look.shape.buttons} options={BUTTON_SHAPES}
              onChange={(v) => patch("shape.buttons", v)} names={{ match: "Match corners", pill: "Pill" }} />
            <Range label="Spacing" path="density" value={look.density} range={RANGES.density} format={pct}
              hint="Below 100% is compact; above is roomier." />
          </div>
        </details>

        <details>
          <summary>Surfaces &amp; buttons</summary>
          <div className="ws-lab-section">
            <Segmented label="Card style" value={look.surface.style} options={SURFACES}
              onChange={(v) => patch("surface.style", v)}
              hint="Glass needs a backdrop behind it to show." />
            <Range label="Shadow" path="surface.shadow" value={look.surface.shadow} range={RANGES.shadow} format={pct} />
            <Segmented label="Main button (Forge)" value={look.cta} options={CTA_STYLES}
              onChange={(v) => patch("cta", v)} />
          </div>
        </details>

        <details>
          <summary>Backdrop &amp; motion</summary>
          <div className="ws-lab-section">
            <Segmented label="Backdrop" value={look.backdrop.kind} options={BACKDROPS}
              onChange={(v) => {
                patch("backdrop.kind", v);
                // A backdrop at 0% looks like nothing happened — give it a
                // visible starting strength.
                if (v !== "none" && look.backdrop.strength === 0) patch("backdrop.strength", 0.7);
              }} />
            <Range label="Backdrop strength" path="backdrop.strength" value={look.backdrop.strength} range={RANGES.backdropStrength} format={pct} />
            <Range label="Film grain" path="backdrop.grain" value={look.backdrop.grain} range={RANGES.grain} format={pct} />
            <Segmented label="Motion" value={look.motion} options={MOTIONS}
              onChange={(v) => patch("motion", v)}
              hint="People who ask their system for reduced motion always get less." />
          </div>
        </details>

        <details>
          <summary>Cover art</summary>
          <div className="ws-lab-section">
            <Segmented label="Generated cover style" value={look.art} options={ART_STYLES}
              onChange={(v) => patch("art", v)}
              hint="Open the Library to compare. Each song keeps its own colours and layout." />
          </div>
        </details>

        <details>
          <summary>Layout</summary>
          <div className="ws-lab-section">
            <Segmented label="Navigation" value={look.layout.nav} options={NAVS}
              onChange={(v) => patch("layout.nav", v)} names={{ top: "Top bar", side: "Sidebar" }}
              hint="The sidebar appears on wide windows only." />
            <Segmented label="Page width" value={look.layout.width} options={WIDTHS}
              onChange={(v) => patch("layout.width", v)} />
            <Segmented label="Player" value={look.layout.player} options={PLAYERS}
              onChange={(v) => patch("layout.player", v)} names={{ bar: "Full-width bar", floating: "Floating" }}
              hint="Play a song to see it." />
          </div>
        </details>

        <details open>
          <summary>Save &amp; share</summary>
          <div className="ws-lab-section">
            <Row label="Save this look in this browser">
              <div className="ws-lab-actions">
                <input
                  type="text"
                  aria-label="Name for this look"
                  placeholder={look.name}
                  value={saveName}
                  maxLength={40}
                  onChange={(e) => setSaveName(e.target.value)}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <button
                  type="button"
                  className="ws-lab-btn"
                  data-kind="primary"
                  onClick={() => {
                    const name = saveName.trim() || look.name;
                    saveAs(name);
                    setSaveName("");
                    say(`Saved “${name}”.`);
                  }}
                >
                  Save
                </button>
              </div>
            </Row>

            {Object.keys(saved).length > 0 && (
              <Row label="Saved looks">
                {Object.entries(saved).map(([name, value]) => (
                  <div key={name} className="ws-lab-saved">
                    <span>{name}</span>
                    <div className="ws-lab-actions">
                      <button type="button" className="ws-lab-btn" onClick={() => {
                        setLook(value, null);
                        setTheme(value.mode);
                      }}>
                        Use
                      </button>
                      <button type="button" className="ws-lab-btn" data-kind="icon"
                        aria-label={`Delete saved look ${name}`} title="Delete"
                        onClick={() => removeSaved(name)}>
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                ))}
              </Row>
            )}

            <Row label="Share" hint="A look is a small JSON file. Send it over to lock it in as a built-in theme.">
              <div className="ws-lab-actions">
                <button type="button" className="ws-lab-btn" onClick={() => void copyJson()}>
                  <Copy /> Copy
                </button>
                <button type="button" className="ws-lab-btn" onClick={downloadJson}>
                  <Download /> Download
                </button>
                <button type="button" className="ws-lab-btn" onClick={() => fileInput.current?.click()}>
                  <Upload /> Open file
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void file.text().then(runImport);
                    e.target.value = "";
                  }}
                />
              </div>
            </Row>

            <Row label="Or paste a look">
              <textarea
                aria-label="Paste look JSON"
                placeholder='{ "name": "…", "color": { … } }'
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
              />
              <div className="ws-lab-actions">
                <button type="button" className="ws-lab-btn" disabled={!pasted.trim()} onClick={() => runImport(pasted)}>
                  Apply pasted look
                </button>
              </div>
            </Row>

            {note && (
              <div className="ws-lab-note" data-error={note.error} role="status">
                {note.text}
              </div>
            )}
          </div>
        </details>
      </div>
    </aside>
  );
}
