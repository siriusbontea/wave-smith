/**
 * tests/look.test.ts — the looks (lib/theme) and the covers they tint.
 *
 * The promises under test: the app's own look is exactly app/globals.css, every
 * look is readable in light and dark, and no colour somebody picks can make
 * words unreadable.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coverArt, coverBars, coverHues, coverMesh, coverRings } from "@/lib/art/cover";
import { contrastRatio, fromHex, hslHue, mix, oklchCss, over, toHex } from "@/lib/theme/color";
import { BOOT_SCRIPT, buildPicked, lookAttrs, looksCss, type ModePicks, pickedCss, STYLE_ID } from "@/lib/theme/css";
import { DEFAULT_LOOK, type Look, lookById, LOOKS, type Mode, MODES, TOKENS } from "@/lib/theme/look";
import {
  ACCENT_MIN,
  BACKDROP_PEAK,
  BANNER_WASH,
  bannersOn,
  buildPalette,
  coverTint,
  DELETE_WASH,
  OWN_TINT,
  pageColors,
  type Palette,
  TEXT_MIN,
} from "@/lib/theme/palette";
import { readChoice } from "@/lib/theme/store";
import { SUGGESTIONS } from "@/lib/theme/suggestions";

const root = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const globals = read("app/globals.css");
/** Room for a screen rounding colours to whole steps. */
const SPARE = 0.1;

/** Every pair of colours the screens put together, as [name, ratio, minimum]. */
function pairs(look: Look, mode: Mode, palette: Palette): [string, number, number][] {
  const { colors, accent2, accentHover, backdrop } = palette;
  const rows: [string, number, number][] = [];
  const surfaces = ["background", "card", "popover", "muted", "secondary", "accent"] as const;
  for (const surface of surfaces) {
    rows.push([`text on ${surface}`, contrastRatio(colors.foreground, colors[surface]), TEXT_MIN]);
    rows.push([`quiet text on ${surface}`, contrastRatio(colors["muted-foreground"], colors[surface]), TEXT_MIN]);
  }
  for (const surface of ["card", "popover", "secondary", "accent"] as const) {
    rows.push([`${surface} label`, contrastRatio(colors[`${surface}-foreground`], colors[surface]), TEXT_MIN]);
  }
  for (const surface of ["background", "card"] as const) {
    rows.push([`warning on ${surface}`, contrastRatio(colors.destructive, colors[surface]), TEXT_MIN]);
    rows.push([`accent on ${surface}`, contrastRatio(colors.primary, colors[surface]), ACCENT_MIN]);
  }
  const label = colors["primary-foreground"];
  rows.push(["button label", contrastRatio(label, colors.primary), TEXT_MIN]);
  rows.push(["button label, pointed at", contrastRatio(label, accentHover), TEXT_MIN]);
  if (look.style?.cta === "gradient") {
    for (let t = 0; t <= 1; t += 0.03) {
      rows.push([`gradient label at ${t}`, contrastRatio(label, mix(colors.primary, accent2, t)), TEXT_MIN]);
    }
  }
  for (const page of pageColors(look, colors, accent2, backdrop)) {
    rows.push(["quiet text on the page", contrastRatio(colors["muted-foreground"], page), TEXT_MIN]);
  }
  return [...rows, ...bannerPairs(look, palette)];
}

/** Text in the red and amber engine banners, over every shade of the page. */
function bannerPairs(look: Look, { colors, accent2, backdrop }: Palette): [string, number, number][] {
  return pageColors(look, colors, accent2, backdrop).flatMap((page) =>
    bannersOn(page, colors.destructive).flatMap((banner, i): [string, number, number][] => [
      [`${i ? "amber" : "red"} banner text`, contrastRatio(colors.foreground, banner), TEXT_MIN],
      [`${i ? "amber" : "red"} banner quiet text`, contrastRatio(colors["muted-foreground"], banner), TEXT_MIN],
    ]),
  );
}

/** The Delete button, and red words straight on every shade of the page. */
function redPairs(look: Look, { colors, accent2, backdrop }: Palette): [string, number, number][] {
  const red = colors.destructive;
  return [
    ["Delete button", contrastRatio(red, over(red, DELETE_WASH, colors.background)), TEXT_MIN + SPARE],
    ...pageColors(look, colors, accent2, backdrop).map((page): [string, number, number] => [
      "red text on the page",
      contrastRatio(red, page),
      TEXT_MIN + SPARE,
    ]),
  ];
}

function expectReadable(look: Look, mode: Mode, palette: Palette, context = "") {
  // The app's own look with nothing picked keeps main's red. Its Delete button has a test of its own.
  const own = look.style === null && !context;
  const rows = [...pairs(look, mode, palette), ...(own ? [] : redPairs(look, palette))];
  for (const [name, ratio, min] of rows) {
    expect(ratio, `${look.id} ${mode} ${context}: ${name}`).toBeGreaterThanOrEqual(min);
  }
}

describe("colour maths", () => {
  it("gives 21:1 for black on white and 1:1 for a colour on itself", () => {
    expect(contrastRatio(fromHex("#000000"), fromHex("#ffffff"))).toBeCloseTo(21, 1);
    expect(contrastRatio(fromHex("#336699"), fromHex("#336699"))).toBeCloseTo(1, 5);
  });

  it("matches a published ratio: #767676 on white is 4.54:1", () => {
    expect(contrastRatio(fromHex("#767676"), fromHex("#ffffff"))).toBeCloseTo(4.54, 2);
  });

  it("takes a picked colour there and back without changing it", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#12ab9f", "#f0b454"]) expect(toHex(fromHex(hex))).toBe(hex);
  });
});

describe("the app's own look", () => {
  // The tables in look.ts exist so contrast can be measured and previews drawn.
  // They must stay a copy of the stylesheet the app really uses.
  for (const [mode, selector] of [
    ["light", ":root"],
    ["dark", ".dark"],
  ] as const) {
    it(`is a copy of globals.css in ${mode} mode`, () => {
      const block = globals.match(new RegExp(`\\n${selector.replace(".", "\\.")} \\{([^}]+)\\}`))?.[1] ?? "";
      const { colors } = buildPalette(DEFAULT_LOOK, mode);
      for (const token of TOKENS) {
        const written = block.match(new RegExp(`--${token}: ([^;]+);`))?.[1]?.replace(/(\d+)%/, (_, n: string) => String(Number(n) / 100));
        expect(oklchCss(colors[token]), token).toBe(written);
      }
    });
  }

  it("adds nothing to the page", () => {
    expect(LOOKS[0]).toBe(DEFAULT_LOOK);
    expect(pickedCss(buildPicked(DEFAULT_LOOK))).toBe("");
    expect(lookAttrs(DEFAULT_LOOK)).toEqual({});
    expect(looksCss()).not.toContain(DEFAULT_LOOK.id);
  });

  it("has a readable Delete button in light mode", () => {
    // The rule in app/look.css: a solid wash, and in light mode a little black in the red.
    const black = Number(read("app/look.css").match(/color: color-mix\(in oklab, var\(--destructive\) (\d+)%, black\);/)![1]);
    const light = buildPalette(DEFAULT_LOOK, "light").colors;
    const words = mix(light.destructive, { l: 0, c: 0, h: 0 }, 1 - black / 100);
    const button = over(light.destructive, DELETE_WASH, light.background);
    expect(contrastRatio(words, button)).toBeGreaterThanOrEqual(TEXT_MIN + SPARE);
    expect(contrastRatio(light.destructive, button)).toBeLessThan(TEXT_MIN); // why the rule is there
  });

  it("has a readable Delete button in dark mode, also when pointed at", () => {
    const wash = Number(read("app/look.css").match(/html\.dark:not[^{]+:hover \{\s*background-color: color-mix\(in oklab, var\(--destructive\) (\d+)%/)![1]) / 100;
    const { destructive, background } = buildPalette(DEFAULT_LOOK, "dark").colors;
    expect(contrastRatio(destructive, over(destructive, wash, background))).toBeGreaterThanOrEqual(TEXT_MIN + SPARE);
    expect(contrastRatio(destructive, over(destructive, 0.3, background))).toBeLessThan(TEXT_MIN); // the component's own
  });

  it("changes only the mode a colour was picked in", () => {
    const css = pickedCss(buildPicked(DEFAULT_LOOK, { dark: { accent: "#74b4ff" } }));
    expect(css).toMatch(/^html\.dark:root:root\{[^}]+\}$/);
    expect(css).toContain(`--primary:${oklchCss(fromHex("#74b4ff"))}`);
    expect(css).toContain("--background:oklch(0.17 0.02 55)");
    expect(lookAttrs(DEFAULT_LOOK, true)).toEqual({ colors: "on" });
  });
});

describe("every look", () => {
  it("has its own id, and an unknown id falls back to the app's own look", () => {
    expect(LOOKS).toHaveLength(8);
    expect(new Set(LOOKS.map((l) => l.id)).size).toBe(8);
    expect(lookById("no-such-look")).toBe(DEFAULT_LOOK);
    expect(lookById(undefined)).toBe(DEFAULT_LOOK);
  });

  for (const look of LOOKS) {
    for (const mode of MODES) {
      it(`${look.id} is readable in ${mode} mode`, () => {
        const palette = buildPalette(look, mode);
        expectReadable(look, mode, palette);
        expect(palette.fixed).toEqual({ accent: false, background: false });
      });
    }
  }

  it("uses only fonts that are installed with the app", () => {
    const fonts = fs.readFileSync(path.join(root, "lib/theme/fonts.ts"), "utf8");
    const files = [...fonts.matchAll(/import "(@fontsource[^"]+)"/g)].map((m) =>
      fs.readFileSync(path.join(root, "node_modules", m[1]!), "utf8"),
    );
    const families = new Set(files.flatMap((css) => [...css.matchAll(/font-family: '([^']+)'/g)].map((m) => m[1]!)));
    for (const look of LOOKS) {
      for (const stack of Object.values(look.style?.fonts ?? {})) {
        const family = stack.match(/^'([^']+)'/)?.[1];
        if (family) expect(families, look.id).toContain(family);
        else expect(stack).toBe("var(--font-sans)");
      }
    }
    expect(files.join("")).not.toMatch(/url\(["']?https?:/);
  });
});

describe("what the contrast checks assume", () => {
  it("looks.css, which the page loads, is what the looks make", async () => {
    await expect(looksCss()).toMatchFileSnapshot("../lib/theme/looks.css");
    expect(read("app/layout.tsx")).toContain('import "@/lib/theme/looks.css"');
  });

  it("backdrop strengths in look.css come from the checked numbers", () => {
    const rules = read("app/look.css").match(/html\[data-ws-backdrop="(glow|aurora|grid)"\][^{]*\{[^}]*\}/g) ?? [];
    const mixes = rules.join("\n").match(/color-mix\([^()]*(?:\([^()]*\)[^()]*)*\)/g) ?? [];
    expect(mixes.length).toBeGreaterThanOrEqual(7);
    for (const mix of mixes) {
      expect(mix).toMatch(
        /^color-mix\(in oklch, (var\(--primary\) var\(--ws-tint-1\)|var\(--ws-accent-2\) var\(--ws-tint-2\)), transparent\)$/,
      );
    }
    // Nothing else in those rules may bring colour or strength of its own.
    expect(rules.join("\n")).not.toMatch(/opacity|oklch\(|rgb|#[0-9a-f]{6}/i);
    for (const look of LOOKS) {
      if (!look.style) continue;
      const { accent, accent2 } = BACKDROP_PEAK[look.style.backdrop.kind];
      const block = looksCss().match(new RegExp(`html\\[data-ws-look="${look.id}"\\]\\{([^}]*)`))?.[1] ?? "";
      expect(block).toContain(`--ws-tint-1:${Math.round(accent * 100)}%`);
      expect(block).toContain(`--ws-tint-2:${Math.round(accent2 * 100)}%`);
    }
  });

  it("the washes are the ones the components use", () => {
    expect(globals).toContain(`color-mix(in oklch, var(--primary) ${OWN_TINT * 100}%, transparent)`);
    const washes = [...read("components/status-banner.tsx").matchAll(/bg-(\w+(?:-500)?)\/(\d+)/g)];
    expect(new Set(washes.map((m) => m[1]))).toEqual(new Set(["destructive", "amber-500"]));
    for (const [, , percent] of washes) expect(Number(percent)).toBe(BANNER_WASH * 100);
    expect(read("app/look.css")).toContain(
      `--ws-wash: color-mix(in oklab, var(--destructive) ${DELETE_WASH * 100}%, transparent);`,
    );
  });

  for (const look of LOOKS) {
    it(`banner text is readable in ${look.id}, light and dark`, () => {
      for (const mode of MODES) {
        for (const [name, ratio] of bannerPairs(look, buildPalette(look, mode))) {
          expect(ratio, `${mode} ${name}`).toBeGreaterThanOrEqual(TEXT_MIN);
        }
      }
    });
  }
});

describe("picked colours", () => {
  const PICKS = [
    "#000000", "#ffffff", "#808080", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff",
    "#00ffff", "#7f3300", "#1c1917", "#f5d0a9", "#5a5a5a", "#b0b0b0", "#336699", "#c0ffee",
  ];

  for (const look of LOOKS) {
    it(`stay readable on ${look.id}, whatever they are`, () => {
      for (const mode of MODES) {
        for (const accent of [undefined, ...PICKS]) {
          for (const background of [undefined, ...PICKS]) {
            if (!accent && !background) continue;
            expectReadable(look, mode, buildPalette(look, mode, { accent, background }), `${accent} on ${background}`);
          }
        }
      }
    });
  }

  it("are used as picked when they work", () => {
    const palette = buildPalette(DEFAULT_LOOK, "dark", { accent: "#74b4ff", background: "#0d1730" });
    expect(toHex(palette.colors.primary)).toBe("#74b4ff");
    expect(toHex(palette.colors.background)).toBe("#0d1730");
    expect(palette.fixed).toEqual({ accent: false, background: false });
  });

  it("are corrected and reported when they do not", () => {
    const faint = buildPalette(DEFAULT_LOOK, "dark", { accent: "#201812" });
    expect(faint.fixed).toEqual({ accent: true, background: false });
    expect(faint.colors.primary.l).toBeGreaterThan(fromHex("#201812").l);

    const pale = buildPalette(DEFAULT_LOOK, "dark", { background: "#fff4e0" });
    expect(pale.fixed.background).toBe(true);
    expect(pale.colors.background.l).toBeLessThan(0.35);

    const deep = buildPalette(DEFAULT_LOOK, "light", { background: "#101040" });
    expect(deep.fixed.background).toBe(true);
    expect(deep.colors.background.l).toBeGreaterThan(0.8);
  });

  it("get a dark label on a light accent and a light label on a dark one", () => {
    const label = (mode: Mode, accent: string) => buildPalette(DEFAULT_LOOK, mode, { accent }).colors["primary-foreground"];
    expect(label("light", "#1f5fb8").l).toBeGreaterThan(0.9);
    expect(label("dark", "#ffff00").l).toBeLessThan(0.3);
  });

  it("never need correcting when they are one of the suggestions", () => {
    for (const look of LOOKS) {
      for (const mode of MODES) {
        for (const { hex, name } of SUGGESTIONS[mode].accent) {
          expect(buildPalette(look, mode, { accent: hex }).fixed.accent, `${look.id} ${mode} ${name}`).toBe(false);
        }
        for (const { hex, name } of SUGGESTIONS[mode].background) {
          expect(buildPalette(look, mode, { background: hex }).fixed.background, `${look.id} ${mode} ${name}`).toBe(false);
        }
      }
    }
  });
});

describe("the stored choice", () => {
  it("keeps what is valid and drops the rest", () => {
    expect(
      readChoice({
        id: "neon",
        picks: {
          neon: { dark: { accent: "#123456", background: "red;}body{display:none" }, sepia: { accent: "#123456" } },
          gone: { dark: { accent: "#123456" } },
          zine: { light: {} },
        },
        extra: true,
      }),
    ).toEqual({ id: "neon", picks: { neon: { dark: { accent: "#123456" } } } });
    for (const junk of [null, 7, "x", [], { id: 3, picks: "no" }]) {
      expect(readChoice(junk)).toEqual({ id: DEFAULT_LOOK.id, picks: {} });
    }
  });

  it("makes text that is safe inside a style tag, and a script that cannot leave its own", () => {
    expect(looksCss()).not.toMatch(/[<>]|url|@import/);
    expect(BOOT_SCRIPT).not.toContain("</");
  });

  /** Runs the boot script against a stand-in page. */
  function boot(stored: unknown) {
    const style = { textContent: "" };
    const attrs: Record<string, string> = {};
    const page = {
      getElementById: (id: string) => (id === STYLE_ID ? style : null),
      documentElement: { setAttribute: (k: string, v: string) => void (attrs[k.replace("data-ws-", "")] = v) },
    };
    const storage = { getItem: () => (typeof stored === "string" ? stored : JSON.stringify(stored)) };
    new Function("localStorage", "document", BOOT_SCRIPT)(storage, page);
    return { css: style.textContent, attrs };
  }

  it("is put back by the boot script exactly as the app draws it", () => {
    const picks: ModePicks = { dark: { accent: "#74b4ff" }, light: { background: "#e6f6ec" } };
    for (const look of LOOKS) {
      const built = buildPicked(look, picks);
      expect(boot({ id: look.id, picks: {}, built })).toEqual({ css: pickedCss(built), attrs: lookAttrs(look, true) });
      expect(boot({ id: look.id, picks: {}, built: {} })).toEqual({ css: "", attrs: lookAttrs(look) });
    }
  });

  it("cannot carry anything but known looks and numbers through the boot script", () => {
    const good = buildPicked(DEFAULT_LOOK, { dark: { accent: "#74b4ff" } }).dark!;
    const bad = (value: unknown) => ({ id: "wavesmith", built: { dark: [[value, 0, 0, 1], ...good.slice(1)] } });
    for (const stored of [
      "not json",
      "null",
      { css: "@import url(http://outside.test/a.css);", attrs: { look: "neon" } },
      { id: "__proto__" },
      { id: "constructor" },
      { id: ["neon"] },
      { id: 'neon"]{}@import url(http://outside.test/b.css);' },
      { id: "wavesmith", built: { dark: "@import url(http://outside.test/c.css);" } },
      { id: "wavesmith", built: { sepia: good, dark: good.slice(1) } },
      bad("0);background:url(http://outside.test/d.png"),
      bad({ toString: "x" }),
      bad(null),
      bad(-1),
      bad(5),
    ]) {
      expect(boot(stored), JSON.stringify(stored).slice(0, 80)).toEqual({ css: "", attrs: {} });
    }
  });
});

describe("covers", () => {
  const hues = (text: string) => [...text.matchAll(/hsl\((\d+)/g)].map((m) => Number(m[1]));
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

  it("keep each song's own colours in the app's own look", () => {
    expect(coverTint(DEFAULT_LOOK, "dark")).toBeNull();
    // Recorded from the app before looks existed.
    expect(coverArt("song-abc-123").stops).toEqual(["hsl(100 66% 34%)", "hsl(121.5 66% 22%)", "hsl(143 66% 16%)"]);
  });

  it("are the same every time and differ between songs", () => {
    const tint = coverTint(lookById("studio"), "dark");
    for (const draw of [coverArt, coverMesh, coverRings, coverBars]) {
      expect(draw("one", tint)).toEqual(draw("one", tint));
      expect(draw("one", tint)).not.toEqual(draw("two", tint));
    }
  });

  it("stay near the look's two hues, and follow a picked accent", () => {
    for (const tint of [
      coverTint(lookById("studio"), "dark")!,
      coverTint(lookById("zine"), "light")!,
      coverTint(DEFAULT_LOOK, "dark", { accent: "#74b4ff" })!,
    ]) {
      for (const seed of ["a", "b", "c", "d", "e"]) {
        const { base, second } = coverHues(seed, tint);
        for (const hue of [base, second]) {
          expect(Math.min(distance(hue, tint.hue), distance(hue, tint.hue2))).toBeLessThanOrEqual(26);
        }
        expect(hues(coverBars(seed, tint).colors.join())).toEqual([base, second]);
      }
    }
    expect(distance(coverTint(DEFAULT_LOOK, "dark", { accent: "#74b4ff" })!.hue, hslHue(fromHex("#74b4ff")))).toBeLessThan(2);
  });

  it("are near grey in a grey look", () => {
    const sats = [...coverArt("a", coverTint(lookById("classic"), "dark")).stops.join().matchAll(/ (\d+)% \d+%\)/g)];
    expect(sats.length).toBeGreaterThan(1);
    for (const [, sat] of sats) expect(Number(sat)).toBeLessThan(15);
  });
});
