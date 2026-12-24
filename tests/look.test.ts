/**
 * tests/look.test.ts — the look system's pure core (lib/theme).
 *
 * Covers the three promises the Look & Feel lab relies on:
 *   1. normalizeLook() never lets a bad value through (imports are untrusted);
 *   2. buildLook() is deterministic and the default look reproduces the
 *      original grey theme's tokens;
 *   3. every built-in direction is readable — WCAG contrast thresholds hold
 *      in BOTH modes, so a preset can't ship with illegible text.
 */
import { describe, expect, it } from "vitest";
import { coverArt, coverBars, coverHues, coverMesh, coverRings } from "@/lib/art/cover";
import { contrastRatio, luminance, type Oklch } from "@/lib/theme/color";
import { BOOT_SCRIPT, buildLook, buildPalette } from "@/lib/theme/css";
import { FONTS, fontMeta, fontStack } from "@/lib/theme/fonts-meta";
import { CLASSIC, normalizeLook, PRESETS, presetById, RANGES } from "@/lib/theme/look";

const opaque = (c: Oklch): Oklch => ({ l: c.l, c: c.c, h: c.h });

describe("colour maths", () => {
  it("maps the OKLCH extremes to black and white", () => {
    expect(luminance({ l: 0, c: 0, h: 0 })).toBeCloseTo(0, 3);
    expect(luminance({ l: 1, c: 0, h: 0 })).toBeCloseTo(1, 3);
  });

  it("gives 21:1 for black on white and 1:1 for a colour on itself", () => {
    const black = { l: 0, c: 0, h: 0 };
    const white = { l: 1, c: 0, h: 0 };
    expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5);
  });

  it("is symmetric", () => {
    const a = { l: 0.7, c: 0.2, h: 293 };
    const b = { l: 0.15, c: 0.01, h: 280 };
    expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 10);
  });
});

describe("font catalogue", () => {
  it("has unique ids and CSS variables", () => {
    expect(new Set(FONTS.map((f) => f.id)).size).toBe(FONTS.length);
    expect(new Set(FONTS.map((f) => f.cssVar)).size).toBe(FONTS.length);
  });

  it("builds a stack that always ends in a generic family", () => {
    for (const f of FONTS) {
      const stack = fontStack(f.id);
      expect(stack.startsWith(`var(${f.cssVar})`)).toBe(true);
      expect(stack).toMatch(/(sans-serif|serif|monospace)$/);
    }
  });
});

describe("normalizeLook", () => {
  it("returns the base look for junk input and never throws", () => {
    for (const junk of [null, undefined, 42, "nope", [], { color: "red" }, { type: { display: 7 } }]) {
      expect(normalizeLook(junk)).toEqual(CLASSIC);
    }
  });

  it("is idempotent for every built-in direction", () => {
    for (const preset of PRESETS) {
      expect(normalizeLook(preset.look)).toEqual(preset.look);
    }
  });

  it("clamps numbers into their ranges", () => {
    const look = normalizeLook({ color: { accentHue: 9999, depth: -5 }, density: 40 });
    expect(look.color.accentHue).toBe(RANGES.accentHue.max);
    expect(look.color.depth).toBe(RANGES.depth.min);
    expect(look.density).toBe(RANGES.density.max);
  });

  it("rejects unknown options and fonts, dropping extra keys", () => {
    const look = normalizeLook({
      cta: "sparkly",
      type: { display: "comic-sans", body: "inter" },
      layout: { nav: "bottom" },
      injected: "<script>",
    });
    expect(look.cta).toBe(CLASSIC.cta);
    expect(look.type.display).toBe(CLASSIC.type.display);
    expect(look.type.body).toBe("inter");
    expect(look.layout.nav).toBe(CLASSIC.layout.nav);
    expect(Object.keys(look)).toEqual(Object.keys(CLASSIC));
  });

  it("limits heading weight to what the chosen face can render", () => {
    const single = FONTS.find((f) => f.minWeight === f.maxWeight);
    expect(single).toBeDefined();
    const look = normalizeLook({ type: { display: single!.id, headingWeight: 900 } });
    expect(look.type.headingWeight).toBe(single!.maxWeight);
  });

  it("trims over-long names", () => {
    expect(normalizeLook({ name: "x".repeat(200) }).name).toHaveLength(40);
  });
});

describe("built-in directions", () => {
  it("have unique ids, real fonts and a lookup", () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const preset of PRESETS) {
      expect(presetById(preset.id)).toBe(preset);
      expect(fontMeta(preset.look.type.display)).toBeDefined();
      expect(fontMeta(preset.look.type.body)).toBeDefined();
      expect(fontMeta(preset.look.type.mono)?.category).toBe("mono");
    }
  });

  // Thresholds: WCAG 2.2 SC 1.4.3 (4.5:1 body text) and SC 1.4.11 (3:1 for
  // graphical objects such as the accent-coloured progress bar).
  for (const preset of PRESETS) {
    for (const mode of ["dark", "light"] as const) {
      it(`${preset.id} is readable in ${mode} mode`, () => {
        const p = buildPalette(preset.look, mode);
        expect(contrastRatio(p.foreground, p.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(opaque(p.mutedForeground), p.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(opaque(p.mutedForeground), p.card)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.primaryForeground, p.primary)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.primary, p.background)).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("buildLook", () => {
  it("is deterministic", () => {
    for (const preset of PRESETS) {
      expect(buildLook(preset.look)).toEqual(buildLook(preset.look));
    }
  });

  it("emits light tokens on html:root and dark tokens on html.dark", () => {
    const { css } = buildLook(CLASSIC);
    expect(css).toMatch(/^html:root\{[^}]+\}html\.dark\{[^}]+\}$/);
    for (const token of ["--background", "--foreground", "--primary", "--border", "--ring"]) {
      expect(css.split(`${token}:`).length).toBe(3); // once per mode
    }
    expect(css).toContain("--spacing:0.25rem");
    expect(css).toContain("--radius:0.625rem");
  });

  it("keeps the default look on the original grey theme", () => {
    const { dark, light } = buildLook(CLASSIC).palette;
    expect(dark.background).toMatchObject({ l: 0.145, c: 0 });
    expect(dark.primary).toMatchObject({ l: 0.92, c: 0 });
    expect(light.background).toMatchObject({ l: 1, c: 0 });
    expect(light.primary).toMatchObject({ l: 0.205, c: 0 });
  });

  it("scales the spacing unit with density", () => {
    const compact = buildLook(normalizeLook({ density: 0.8 })).css;
    expect(compact).toContain("--spacing:0.2rem");
  });

  it("produces only CSS-safe output, whatever was imported", () => {
    const hostile = normalizeLook({
      name: "</style><script>alert(1)</script>",
      type: { display: "x;} body{display:none", headingCase: "none;}" },
      surface: { style: "</style>" },
    });
    const { css, attrs } = buildLook(hostile);
    expect(css).not.toMatch(/[<>]/);
    expect(css).not.toContain("display:none");
    for (const value of Object.values(attrs)) expect(value).toMatch(/^[a-z]+$/);
  });

  it("ships a boot script that cannot break out of its tag", () => {
    expect(BOOT_SCRIPT).not.toContain("</");
    expect(BOOT_SCRIPT.startsWith("(function(){try{")).toBe(true);
  });
});

describe("alternative cover styles", () => {
  it("are deterministic per seed and leave the original style untouched", () => {
    const seed = "song-abc-123";
    expect(coverMesh(seed)).toEqual(coverMesh(seed));
    expect(coverRings(seed)).toEqual(coverRings(seed));
    expect(coverBars(seed)).toEqual(coverBars(seed));
    expect(coverHues(seed)).toEqual(coverHues(seed));
    expect(coverArt(seed)).toEqual(coverArt(seed));
  });

  it("differ between songs", () => {
    expect(coverBars("seed-one").heights).not.toEqual(coverBars("seed-two").heights);
    expect(coverRings("seed-one").rings).not.toEqual(coverRings("seed-two").rings);
  });

  it("stay inside the drawing bounds", () => {
    for (const seed of ["a", "b", "c", "long-seed-value-0001"]) {
      for (const h of coverBars(seed).heights) {
        expect(h).toBeGreaterThanOrEqual(0.1);
        expect(h).toBeLessThanOrEqual(0.9);
      }
      const { base, second } = coverHues(seed);
      expect(base).toBeGreaterThanOrEqual(0);
      expect(base).toBeLessThan(360);
      expect(second).toBeLessThan(360);
    }
  });
});
