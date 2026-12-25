/**
 * e2e/appearance.spec.ts — Settings → Appearance, and the promise that the app
 * looks as it always did until somebody chooses otherwise.
 */
import os from "node:os";
import { expect, type Page, test } from "@playwright/test";
import { dismissTourIfPresent, madeUpSong } from "./helpers";

const ORIGIN = "http://127.0.0.1:3100";
const LOOKS = ["wavesmith", "classic", "studio", "neon", "analog", "zine", "aurora", "mainstage"];
const HEADERS = { "Content-Type": "application/json", "x-wavesmith-request": "1", Origin: ORIGIN };

/** From app/globals.css on main before looks were added (commit 6c7ce6e). */
const BEFORE = {
  light: {
    "--background": "oklch(0.975 0.012 85)",
    "--foreground": "oklch(0.22 0.03 55)",
    "--primary": "oklch(0.52 0.13 48)",
  },
  dark: {
    "--background": "oklch(0.17 0.02 55)",
    "--foreground": "oklch(0.96 0.015 85)",
    "--primary": "oklch(0.82 0.12 78)",
  },
};

/** What a CSS colour looks like on screen, as [red, green, blue]. The build may
 *  rewrite oklch() as lab(), so the written values cannot be compared. */
function paint(page: Page, color: string): Promise<number[]> {
  return page.evaluate((c) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = c.startsWith("--") ? getComputedStyle(document.documentElement).getPropertyValue(c) : c;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, color);
}

const look = (page: Page) => page.evaluate(() => document.documentElement.getAttribute("data-ws-look"));

/** React reports a page that differs from the server's as a console error. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test.beforeEach(async ({ page }) => dismissTourIfPresent(page));

for (const mode of ["dark", "light"] as const) {
  test(`the default look has main's colours in ${mode} mode`, async ({ page }) => {
    await page.addInitScript((m) => localStorage.setItem("theme", m), mode);
    for (const path of ["/", "/library", "/settings"]) {
      await page.goto(path);
      for (const [name, expected] of Object.entries(BEFORE[mode])) {
        expect(await paint(page, name), `${path} ${name}`).toEqual(await paint(page, expected));
      }
    }
    expect(await page.evaluate(() => [...document.documentElement.attributes].filter((a) => a.name.startsWith("data-ws-")).length)).toBe(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ws-")))).toEqual([]);
  });
}

test("a chosen look survives a reload and is there before the app's code runs", async ({ page, request }) => {
  const errors = collectErrors(page);
  await page.goto("/settings");
  await page.getByTestId("look-neon").check();
  expect(await look(page)).toBe("neon");
  const chosen = await paint(page, "--primary");
  expect(chosen).not.toEqual(await paint(page, BEFORE.dark["--primary"]));

  await page.reload();
  await expect(page.getByTestId("look-neon")).toBeChecked();
  expect(await paint(page, "--primary")).toEqual(chosen);
  expect(errors).toEqual([]);

  // The server knows nothing of the choice; the page itself applies it.
  const html = await (await request.get("/")).text();
  expect(html.match(/<html[^>]*>/)![0]).not.toContain("data-ws-");
  expect(html).toContain('<style id="ws-look"></style>');
  await page.route("**/_next/static/chunks/**", (route) =>
    route.request().resourceType() === "script" ? route.abort() : route.continue(),
  );
  await page.goto("/");
  expect(await look(page)).toBe("neon");
  expect(await paint(page, "--primary")).toEqual(chosen);
});

test("accent and background can be changed and put back", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByTestId("color-reset")).toBeDisabled();
  await page.getByRole("button", { name: "Accent: Blue" }).click();
  await page.getByTestId("color-background").fill("#0d1730");
  const accent = await paint(page, "--primary");
  const background = await paint(page, "--background");
  expect(accent).not.toEqual(await paint(page, BEFORE.dark["--primary"]));
  expect(background).not.toEqual(await paint(page, BEFORE.dark["--background"]));
  await expect(page.getByTestId("color-note")).toHaveText("");

  await page.reload();
  await expect(page.getByTestId("color-accent")).toHaveValue("#74b4ff");
  expect(await paint(page, "--primary")).toEqual(accent);
  expect(await paint(page, "--background")).toEqual(background);

  await page.getByTestId("color-reset").click();
  expect(await paint(page, "--primary")).toEqual(await paint(page, BEFORE.dark["--primary"]));
  expect(await paint(page, "--background")).toEqual(await paint(page, BEFORE.dark["--background"]));
  expect(await page.evaluate(() => localStorage.getItem("ws-look"))).toBeNull();
});

test("a colour that would hide the words is corrected, and the page says so", async ({ page }) => {
  await page.goto("/settings");
  await page.getByTestId("color-background").fill("#ffffff");
  await expect(page.getByTestId("color-note")).toContainText("too light for dark mode");
  expect(Math.max(...(await paint(page, "--background")))).toBeLessThan(80);
  await page.getByTestId("color-reset").click();
  await page.getByTestId("color-accent").fill("#1a1410");
  await expect(page.getByTestId("color-note")).toContainText("The accent you picked");
  expect(Math.max(...(await paint(page, "--primary")))).toBeGreaterThan(80);

  // Only the background is picked: the note must not blame an accent nobody
  // chose, and the accent picker shows the shade in use.
  await page.getByTestId("color-reset").click();
  await page.getByTestId("theme-select").click();
  await page.getByRole("option", { name: "Light" }).click();
  await page.getByTestId("color-background").fill("#ff0000");
  await expect(page.getByTestId("color-note")).toContainText("This look's accent did not stand out");
  await expect(page.getByTestId("color-note")).not.toContainText("you picked");
  const used = `#${(await paint(page, "--primary")).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  await expect(page.getByTestId("color-accent")).toHaveValue(used);
});

test("looks can be chosen with the keyboard, and light or dark still works", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Wavesmith" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Classic" })).toBeChecked();
  expect(await look(page)).toBe("classic");

  const saved = page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith("/api/settings"));
  await page.getByTestId("theme-select").click();
  await page.getByRole("option", { name: "Light" }).click();
  expect((await saved).postDataJSON()).toEqual({ theme: "light" });
  await expect(page.locator("html")).toHaveClass(/light/);
  expect(Math.max(...(await paint(page, "--background")))).toBe(255);
});

test("no look makes a 390 px screen scroll sideways", async ({ page }) => {
  // Forty page loads. On a busy computer they take longer than the usual minute.
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  const song = await madeUpSong(page, "Slow piano ballad, rain on the window and nobody home (take 1)");
  for (const id of LOOKS) {
    await page.goto("/settings");
    await page.getByTestId(`look-${id}`).check();
    for (const path of ["/settings", "/", "/library", `/library/${song}`]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      if (path.endsWith(song)) await expect(page.getByTestId("mini-player")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${id} ${path}`).toBeLessThanOrEqual(0);
    }
  }
});

test("the player keeps its height on a phone, however long the title", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = "Slow piano ballad, rain on the window, nobody home (take 12)";
  expect(title).toHaveLength(60);
  const song = await madeUpSong(page, title);
  for (const id of LOOKS) {
    await page.goto("/settings");
    await page.getByTestId(`look-${id}`).check();
    await page.goto(`/library/${song}`);
    await page.getByTestId("song-play").click();
    const player = page.getByTestId("mini-player");
    await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const box = (await player.boundingBox())!;
    // Cover, title and button on one line, the seek bar under it: 94 px on main.
    expect(box.height, id).toBeLessThanOrEqual(104);
    const button = (await player.getByRole("button", { name: "Pause" }).boundingBox())!;
    expect(button.y - box.y, id).toBeLessThan(24);
    expect(button.x + button.width, id).toBeLessThanOrEqual(box.x + box.width);
    // Cut short on screen, whole for a screen reader.
    await expect(player.getByRole("link", { name: title })).toBeVisible();
    expect(await player.getByText(title).evaluate((e) => e.scrollWidth > e.clientWidth), id).toBe(true);
  }
});

test("the seek bar stays long enough to use in wider windows", async ({ page }) => {
  test.setTimeout(90_000);
  const base = "Slow piano ballad, rain on the window, nobody home, and the long way back (take 12) ";
  const song = await madeUpSong(page, base.slice(0, 79) + ")");
  for (const id of LOOKS) {
    await page.goto("/settings");
    await page.getByTestId(`look-${id}`).check();
    await page.goto(`/library/${song}`);
    await page.getByTestId("song-play").click();
    const player = page.getByTestId("mini-player");
    await expect(player.getByRole("link")).toHaveText(/^.{80}$/);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [640, 768, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      const bar = (await player.locator('[data-slot="slider"]').boundingBox())!;
      expect(bar.width, `${id} at ${width}`).toBeGreaterThanOrEqual(240);
    }
  }
});

test("the seek bar stays long enough in the standard look with a middle-length title", async ({ page }) => {
  // 165 px and 150 px before the rule was there for this look.
  for (const [width, length] of [
    [640, 40],
    [768, 60],
  ] as const) {
    const title = "Slow piano ballad, rain on the window, nobody home (take 12)".slice(0, length - 1) + ")";
    const song = await madeUpSong(page, title);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/library/${song}`);
    expect(await look(page)).toBeNull();
    const player = page.getByTestId("mini-player");
    await expect(player.getByRole("link")).toHaveText(title);
    await page.evaluate(() => document.fonts.ready);
    const bar = (await player.locator('[data-slot="slider"]').boundingBox())!;
    expect(bar.width, `${length} characters at ${width}`).toBeGreaterThanOrEqual(240);
  }
});

test("stored data cannot reach another computer or break the page", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== "127.0.0.1") outside.push(r.url());
  });
  const css = '@import url("http://outside.test/a.css"); html{background:url(http://outside.test/b.png)!important}';
  const row = ["0 0 0);background:url(http://outside.test/c.png);--x:(0", 0, 0, 1];
  for (const planted of [
    { id: "neon", css, attrs: { look: "neon", onclick: "x" }, built: { dark: css } },
    { id: `neon"]{}${css}`, built: { dark: Array(21).fill(row) } },
    { id: "zine", picks: { zine: { dark: { accent: css, background: `#000000;${css}` } } } },
    css,
  ]) {
    await page.goto("/");
    await page.evaluate((value) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      for (const key of ["ws-look", "ws-look-built"]) localStorage.setItem(key, text);
    }, planted);
    await page.goto("/");
    await expect(page.getByTestId("forge")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.getElementById("ws-look")!.textContent)).toBe("");
    // The first version's key is cleared away.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ws-look-built"))).toBeNull();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundImage)).toBe("none");
  }
  expect(outside).toEqual([]);
});

test("Settings says so when this browser will not keep the choice", async ({ page }) => {
  await page.goto("/settings");
  await page.getByTestId("look-classic").check();
  await expect(page.getByTestId("look-not-saved")).toHaveText("");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.getByTestId("look-neon").check();
  expect(await look(page)).toBe("neon");
  await expect(page.getByTestId("look-not-saved")).toContainText("not letting Wavesmith save your choice");
});

test("blocked storage is mentioned only once there is a choice to lose", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.goto("/settings");
  await expect(page.getByTestId("look-wavesmith")).toBeChecked();
  await expect(page.getByTestId("look-not-saved")).toHaveText("");
  await page.getByTestId("look-zine").check();
  expect(await look(page)).toBe("zine");
  await expect(page.getByTestId("look-not-saved")).toContainText("not letting Wavesmith save your choice");
});

test("the waveform is drawn on a freshly opened song and follows the look", async ({ page }) => {
  const id = await madeUpSong(page, "Night drive");

  /** The solid colour the wave is painted with, next to the variable it should be. */
  const wave = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="waveform"] > div')?.shadowRoot?.querySelector("canvas");
      if (!canvas?.width) return null;
      const read = (c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      const swatch = document.createElement("canvas");
      swatch.width = swatch.height = 1;
      const ctx = swatch.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--muted-foreground");
      ctx.fillRect(0, 0, 1, 1);
      const want = read(swatch);
      const data = read(canvas);
      let solid = 0;
      let match = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) continue;
        solid += 1;
        if ([0, 1, 2].every((k) => Math.abs(data[i + k]! - want[k]!) <= 2)) match += 1;
      }
      return solid > 500 && match / solid > 0.95;
    });
  await page.goto(`/library/${id}`);
  await expect.poll(wave, { timeout: 15_000 }).toBe(true);
  await page.goto("/settings");
  await page.getByTestId("look-studio").check();
  await page.goto(`/library/${id}`);
  await expect.poll(wave, { timeout: 15_000 }).toBe(true);
});

test("a paired phone keeps its own look", async ({ page, request, browser }) => {
  const phone = async (action: string) => (await request.post("/api/phone", { data: { action }, headers: HEADERS })).ok();
  expect(await phone("enable")).toBe(true);
  expect(await phone("lan-on")).toBe(true);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const status = (await (await request.get("/api/phone")).json()) as { port: number; invite: { code: string } };
    const host = Object.values(os.networkInterfaces()).flat().find((n) => n && !n.internal && n.family === "IPv4")!.address;
    const origin = `http://${host}:${status.port}`;
    const mobile = await context.newPage();
    const writes: string[] = [];
    mobile.on("request", (r) => {
      if (r.method() !== "GET" && r.url().includes("/api/")) writes.push(r.url());
    });
    await mobile.goto(`${origin}/pair`);
    await mobile.locator("input[name=code]").fill(status.invite.code);
    await mobile.getByRole("button", { name: "Pair" }).click();
    await mobile.waitForURL(`${origin}/`);
    await mobile.goto(`${origin}/settings`);
    await mobile.getByTestId("look-aurora").check();
    await mobile.getByTestId("theme-select").click();
    await mobile.getByRole("option", { name: "Light" }).click();
    await mobile.reload();
    await expect(mobile.getByTestId("look-aurora")).toBeChecked();
    await expect(mobile.locator("html")).toHaveClass(/light/);
    expect(writes).toEqual([]);

    await page.goto("/settings");
    await expect(page.getByTestId("look-wavesmith")).toBeChecked();
    await expect(page.locator("html")).toHaveClass(/dark/);
  } finally {
    await context.close();
    await phone("disable");
  }
});
