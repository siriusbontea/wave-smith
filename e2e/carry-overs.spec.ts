/**
 * e2e/carry-overs.spec.ts — small helps for people who are not engineers:
 * explanations, kept drafts, title ideas, a tidy library, reachable buttons.
 * Nothing outside this computer is contacted: the hosted writer is a small
 * server this test runs on 127.0.0.1.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { dismissTourIfPresent, madeUpSong } from "./helpers";

const HEADERS = { "Content-Type": "application/json", "x-wavesmith-request": "1", Origin: "http://127.0.0.1:3100" };
const KEPT = "wavesmith.createDraft";

const prompt = (page: Page) => page.getByTestId("prompt-input");
const lyrics = (page: Page) => page.getByTestId("lyrics-input");
const undo = (page: Page) => page.getByTestId("draft-undo").getByRole("button", { name: "Undo" });

/** A page from another browser: its own storage, and a touch screen when asked. */
async function freshPage(browser: Browser, options: Parameters<Browser["newContext"]>[0]): Promise<Page> {
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3100", ...options });
  return context.newPage();
}

/** A hosted writer on this computer. `reply` is what it answers, or null for never. */
async function withWriter(page: Page, run: (writer: { sent: string[]; dropped: () => number; reply: (text: string | null) => void }) => Promise<void>) {
  const sent: string[] = [];
  let dropped = 0;
  let answer: string | null = null;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      sent.push((JSON.parse(body) as { messages: Array<{ content: string }> }).messages[1]!.content);
      res.on("close", () => {
        if (!res.writableEnded) dropped += 1;
      });
      if (answer === null) return;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: answer } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const patch = async (data: unknown) =>
    expect((await page.request.patch("/api/settings", { data, headers: HEADERS })).ok()).toBe(true);
  try {
    await patch({
      connectionMode: "service",
      lyricService: "custom",
      serviceSetup: { service: "custom", address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: "m" },
    });
    await run({ sent, dropped: () => dropped, reply: (text) => (answer = text) });
  } finally {
    // The suite shares one server. Leave it local, with no address.
    await patch({ connectionMode: "local", serviceSetup: { service: "custom", clearApiKey: true, address: "", model: "" } });
    server.closeAllConnections();
    server.close();
  }
}

test.beforeEach(async ({ page }) => dismissTourIfPresent(page));

test("explanations open by keyboard and by touch, and close again", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByTestId("advanced-tab").click();
  for (const about of ["BPM", "Key", "Time signature", "Seed", "Length", "Variations", "Style", "Explicit", "Enhance"]) {
    await expect(page.getByRole("button", { name: `About ${about}`, exact: true })).toBeVisible();
  }
  const tip = page.getByTestId("info-tip");
  await page.getByLabel("BPM", { exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(tip).toContainText("Beats per minute");
  await page.keyboard.press("Enter");
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  // A mouse opens it by pointing. A click must not take it away again.
  await page.getByRole("button", { name: "About Seed", exact: true }).click();
  await page.waitForTimeout(300);
  await expect(tip).toContainText("random choices");

  const phone = await freshPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await phone.goto("/");
    await phone.getByTestId("advanced-tab").tap();
    for (const [about, words] of [
      ["Time signature", "a waltz is 3/4"],
      ["Seed", "random choices"],
    ] as const) {
      const button = phone.getByRole("button", { name: `About ${about}`, exact: true });
      const size = (await button.boundingBox())!;
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
      await button.tap();
      const opened = phone.getByTestId("info-tip");
      await expect(opened).toContainText(words);
      const box = (await opened.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await button.tap();
      await expect(opened).toHaveCount(0);
    }
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await phone.context().close();
  }
});

test("a half-written song survives leaving and reloading, until Start over", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
  await page.goto("/");
  await expect(page.getByTestId("start-over")).toHaveCount(0);
  await prompt(page).fill("harbour lights, half an idea");
  await lyrics(page).fill("[verse]\nHalf a line");
  await page.getByTestId("advanced-tab").click();
  await page.locator("#seed").fill("77");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.getByTestId("library-search")).toBeVisible();
  await page.getByRole("link", { name: "Create", exact: true }).click();
  await expect(prompt(page)).toHaveValue("harbour lights, half an idea");

  await page.reload();
  await expect(prompt(page)).toHaveValue("harbour lights, half an idea");
  await expect(lyrics(page)).toHaveValue("[verse]\nHalf a line");
  await expect(page.locator("#seed")).toHaveValue("77");

  // It is this browser's own business.
  expect(sent.join("\n")).not.toContain("harbour");
  expect(await (await page.request.get("/api/library/export")).text()).not.toContain("harbour");

  await page.getByTestId("start-over").click();
  await expect(prompt(page)).toHaveValue("");
  await expect(prompt(page)).toBeFocused();
  // One slip and one key must not cost a lyric. Nor may a reload.
  await page.keyboard.type("x");
  await undo(page).click();
  await expect(lyrics(page)).toHaveValue("[verse]\nHalf a line");
  await expect(prompt(page)).toHaveValue("harbour lights, half an idea");
  await page.getByTestId("start-over").click();
  await page.reload();
  await expect(prompt(page)).toHaveValue("");
  await undo(page).click();
  await expect(prompt(page)).toHaveValue("harbour lights, half an idea");

  // The next forge ends that, here and in the browser's storage.
  await page.getByTestId("start-over").click();
  await prompt(page).fill("another song");
  await page.route("**/api/generate", (route) => route.fulfill({ status: 202, json: { jobId: "none", merged: false } }));
  await page.getByTestId("forge").click();
  await expect(undo(page)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEPT)).not.toContain("harbour");
});

test("a tempo, key and metre from an earlier song are never hidden", async ({ page }) => {
  const forged: Array<Record<string, unknown>> = [];
  await page.route("**/api/generate", (route) => {
    forged.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 202, json: { jobId: "none", merged: false } });
  });
  const line = page.getByTestId("hidden-settings");
  await withWriter(page, async ({ reply }) => {
    reply(JSON.stringify({ lyrics: "[verse]\nOne two three", bpm: 84, keyScale: "F minor", timeSignature: "3", styleTags: [] }));
    await page.goto("/");
    await prompt(page).fill("a waltz");
    await expect(line).toHaveCount(0);
    await page.getByTestId("generate-lyrics").click();
    await expect(line).toContainText("Also set for this song: 84 BPM, F minor, 3/4.");
    await page.getByTestId("forge").click();
    await expect.poll(() => forged.length).toBe(1);
    expect(forged[0]).toMatchObject({ bpm: 84, keyScale: "F minor", timeSignature: "3" });

    await page.getByRole("link", { name: "Library", exact: true }).click();
    await page.getByRole("link", { name: "Create", exact: true }).click();
    await expect(line).toContainText("84 BPM, F minor, 3/4");
    await page.reload();
    await expect(line).toContainText("84 BPM, F minor, 3/4");
    await prompt(page).fill("fast 4/4 punk about skateboards");
    await line.getByRole("button", { name: "Set back to Auto" }).click();
    await expect(line).toHaveCount(0);
    await page.getByTestId("forge").click();
    await expect.poll(() => forged.length).toBe(2);
    for (const key of ["bpm", "keyScale", "timeSignature", "seed", "durationS"]) expect(forged[1]).not.toHaveProperty(key);
  });
});

test("Undo leads back to the person's own words after Improve twice and after Enhance", async ({ page }) => {
  const mine = "MY OWN WORDS";
  const improve = async (now: RegExp) => {
    await page.getByTestId("improve-description").click();
    await expect(prompt(page)).toHaveValue(now);
  };
  await page.goto("/");
  await prompt(page).fill(mine);
  await lyrics(page).fill("[verse]\nMine too");
  await improve(/^MY OWN WORDS, demo description/);
  await improve(/demo description.*demo description/);
  await page.reload();
  await undo(page).click();
  await expect(prompt(page)).toHaveValue(mine);

  // Enhance fills BPM, key, metre and length too. None of it may stay behind.
  await improve(/demo description/);
  await page.getByTestId("enhance").click();
  await expect(prompt(page)).toHaveValue(/detailed mock caption/);
  await expect(page.getByTestId("hidden-settings")).toContainText("Also set for this song: 120 BPM, A minor, 4/4.");
  await expect(page.getByTestId("draft-undo")).toContainText(
    "Undo brings back “MY OWN WORDS” and the earlier length, BPM, key and time signature.",
  );
  await undo(page).click();
  await expect(prompt(page)).toHaveValue(mine);
  await expect(lyrics(page)).toHaveValue("[verse]\nMine too");
  await expect(page.getByTestId("hidden-settings")).toHaveCount(0);
  await page.getByTestId("draft-undo").getByRole("button", { name: "Redo" }).click();
  await expect(prompt(page)).toHaveValue(/detailed mock caption/);
});

test("typed words survive every button, and the way back says what it brings", async ({ page }) => {
  await page.route("**/api/generate", (route) => route.fulfill({ status: 202, json: { jobId: "none", merged: false } }));
  const back = page.getByTestId("draft-undo");
  const redo = back.getByRole("button", { name: "Redo" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await prompt(page).fill("SONG A");
  await page.getByTestId("start-over").click();
  await prompt(page).fill("SONG B by hand");
  await lyrics(page).fill("[verse]\nB, line by line");
  await undo(page).click();
  await expect(prompt(page)).toHaveValue("SONG A");
  await page.reload();
  await expect(back).toContainText("Redo brings back “SONG B by hand” and the lyrics “[verse] B, line by line”.");
  // Another button in between: Redo is gone, the song is not.
  await page.getByTestId("improve-description").click();
  await expect(prompt(page)).toHaveValue(/demo description/);
  await expect(redo).toHaveCount(0);
  await undo(page).click();
  await expect(prompt(page)).toHaveValue("SONG A");
  const [left, right] = [(await undo(page).boundingBox())!, (await redo.boundingBox())!];
  expect(left.y).toBe(right.y);
  await undo(page).click();
  await expect(prompt(page)).toHaveValue("SONG B by hand");
  await expect(lyrics(page)).toHaveValue("[verse]\nB, line by line");

  // After a forge, nothing on the page is about the song before.
  await page.getByTestId("improve-description").click();
  await expect(back).toContainText("Undo brings back “SONG B by hand”");
  await page.getByTestId("forge").click();
  await expect(back).toHaveText("");
  await prompt(page).fill("SONG C");
  await expect(back).toHaveText("");
  await page.reload();
  await expect(prompt(page)).toHaveValue("SONG C");
  await expect(back).toHaveText("");

  // A preset is a button too.
  await page.getByTestId("preset").first().click();
  await expect(back).toContainText("Undo brings back “SONG C”.");
  await undo(page).click();
  await expect(prompt(page)).toHaveValue("SONG C");
});

test("the page says so when the browser keeps nothing, or not all of it", async ({ page }) => {
  await page.goto("/");
  await lyrics(page).fill("x".repeat(12_000));
  await expect(page.getByText("Only the first 10,000 will be used.")).toBeVisible();
  await expect(page.getByTestId("too-long-to-keep")).toHaveCount(0);
  await page.reload();
  await expect(lyrics(page)).toHaveValue("x".repeat(12_000));
  await lyrics(page).fill("x".repeat(50_001));
  await expect(page.getByTestId("too-long-to-keep")).toBeVisible();
  await expect(page.getByTestId("not-kept")).toHaveCount(0);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("full");
    };
  });
  await prompt(page).fill("rain");
  await expect(page.getByTestId("not-kept")).toBeVisible();
});

test("Forge leaves the draft where it is", async ({ page }) => {
  await page.route("**/api/generate", (route) => route.fulfill({ status: 202, json: { jobId: "none", merged: false } }));
  await page.goto("/");
  await prompt(page).fill("kept after forging");
  await page.getByTestId("forge").click();
  await expect(page.getByText("Forging…")).toBeVisible();
  await page.reload();
  await expect(prompt(page)).toHaveValue("kept after forging");
});

test("Improve description replaces the text once, says who helped, and can be undone", async ({ page }) => {
  await withWriter(page, async ({ sent, dropped, reply }) => {
    const before = "boats at night,\n  two spaces";
    await page.goto("/");
    await prompt(page).fill(before);
    await expect(page.getByTestId("improve-sends")).toHaveText(
      "Improve description sends your description to your custom service, one request each time.",
    );
    reply(JSON.stringify({ description: "Boats at night, slow guitar, low voice" }));
    const button = page.getByTestId("improve-description");
    const twice = () =>
      button.evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
      });
    await twice();
    await expect(prompt(page)).toHaveValue("Boats at night, slow guitar, low voice");
    expect(sent).toEqual([`Idea: ${before}`]);
    await undo(page).click();
    await expect(prompt(page)).toHaveValue(before);
    await expect(undo(page)).toHaveCount(0);

    // An answer that is not a description is never shown. The local writer's is.
    reply("<html>Access denied 0451</html>");
    await button.click();
    await expect(page.getByTestId("draft-undo")).toContainText(
      "Your custom service answered, but not with a description Wavesmith can use. The local writer wrote this description instead.",
    );
    expect(await page.content()).not.toContain("0451");

    // Nobody waits any more: leaving stops one request, Start over the next.
    reply(null);
    await twice();
    await expect.poll(() => sent.length).toBe(3);
    await page.getByRole("link", { name: "Library", exact: true }).click();
    await expect.poll(dropped).toBe(1);
    await page.getByRole("link", { name: "Create", exact: true }).click();
    await page.getByTestId("improve-description").click();
    await expect.poll(() => sent.length).toBe(4);
    await page.getByTestId("start-over").click();
    await expect.poll(dropped).toBe(2);
    await expect(prompt(page)).toHaveValue("");
  });
});

test("Suggest titles offers ideas for the box, and Undo puts the old title back", async ({ page }) => {
  const id = await madeUpSong(page, "Untitled (take 1)", { lyrics: "[verse]\nRain on the window", timeSignature: "6" });
  await withWriter(page, async ({ sent, reply }) => {
    reply(JSON.stringify({ titles: ["Window Rain", "Nobody Home"] }));
    await page.goto(`/library/${id}`);
    await expect(page.getByTestId("titles-send")).toHaveText(
      "Suggest titles sends this song's description and lyrics to your custom service, one request each time.",
    );
    // "6" is six-eight, not 6/4.
    await expect(page.locator("#time")).toHaveText("6/8");
    const title = page.getByLabel("Title", { exact: true });
    const ideas = page.getByTestId("title-ideas");
    await page.getByTestId("suggest-titles").evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
    await ideas.getByRole("button", { name: "Window Rain" }).click();
    expect(sent).toEqual(["Song description: night drive\n\nLyrics:\n[verse]\nRain on the window"]);
    await ideas.getByRole("button", { name: "Nobody Home" }).click();
    await expect(title).toHaveValue("Nobody Home");
    await ideas.getByRole("button", { name: "Undo" }).click();
    await expect(title).toHaveValue("Untitled (take 1)");
    await ideas.getByRole("button", { name: "Window Rain" }).click();
    await title.fill("My own");
    await expect(ideas.getByRole("button", { name: "Undo" })).toHaveCount(0);
  });
});

test("a paired phone has its own draft, and can use the writer", async ({ page, request, browser }) => {
  const phone = async (action: string) => (await request.post("/api/phone", { data: { action }, headers: HEADERS })).ok();
  await page.goto("/");
  await prompt(page).fill("only on the computer");
  expect(await phone("enable")).toBe(true);
  expect(await phone("lan-on")).toBe(true);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const status = (await (await request.get("/api/phone")).json()) as { port: number; invite: { code: string } };
    const host = Object.values(os.networkInterfaces()).flat().find((n) => n && !n.internal && n.family === "IPv4")!.address;
    const origin = `http://${host}:${status.port}`;
    const mobile = await context.newPage();
    await mobile.goto(`${origin}/pair`);
    await mobile.locator("input[name=code]").fill(status.invite.code);
    await mobile.getByRole("button", { name: "Pair" }).click();
    await mobile.waitForURL(`${origin}/`);
    await expect(mobile.getByTestId("generate-lyrics")).toBeVisible();
    await expect(prompt(mobile)).toHaveValue("");
    await prompt(mobile).fill("only on the phone");
    await mobile.getByTestId("improve-description").click();
    await expect(prompt(mobile)).toHaveValue("only on the phone, demo description, warm pads, steady drums, soft voice");
    await mobile.getByTestId("draft-undo").getByRole("button", { name: "Undo" }).click();
    await mobile.reload();
    await expect(prompt(mobile)).toHaveValue("only on the phone");
    await page.reload();
    await expect(prompt(page)).toHaveValue("only on the computer");
  } finally {
    await context.close();
    await phone("disable");
  }
});

test("takes of one idea stay together, and single songs share a row", async ({ page }) => {
  const song = (id: string, group: string) => ({
    id, title: id, prompt: id, lyrics: null, tags: [], bpm: null, keyScale: null, timeSignature: null, durationS: 10, seed: null,
    model: "demo", variationGroupId: group, audioPath: `${id}/master.mp3`, lrc: null, qualityScore: null, artSeed: id, favorite: false, createdAt: 0,
  });
  const songs = [song("one", "a"), song("two", "b"), song("pair 1", "c"), song("pair 2", "c"), song("three", "d")];
  await page.route("**/api/songs", (route) => route.fulfill({ json: { songs } }));
  const card = async (name: string) => (await page.getByTestId("song-item").filter({ hasText: name }).boundingBox())!;
  await page.goto("/library");
  await expect(page.getByTestId("song-item")).toHaveCount(5);
  await expect(page.getByText("2 variations")).toBeVisible();
  // Four columns: one, two and the pair, all in line.
  const row = await Promise.all(["one", "two", "pair 1", "pair 2"].map(card));
  expect(new Set(row.map((box) => Math.round(box.y))).size).toBe(1);
  expect(row.map((box) => box.x)).toEqual([...row.map((box) => box.x)].sort((a, b) => a - b));

  await page.setViewportSize({ width: 390, height: 844 });
  expect(Math.round((await card("one")).y)).toBe(Math.round((await card("two")).y));
  expect(Math.round((await card("pair 1")).y)).toBe(Math.round((await card("pair 2")).y));
  expect((await card("pair 1")).y).toBeGreaterThan((await card("one")).y);
  // "three" is alone in its row: no empty label line above it.
  const alone = page.getByTestId("song-group").last();
  await expect(alone).toContainText("three");
  // 13 px is the card's own edge. An empty label would add 24.
  expect((await card("three")).y - (await alone.boundingBox())!.y).toBeLessThan(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("the banner says when the engine is not there at all, and what to do", async ({ page }) => {
  const health = (await (await page.request.get("/api/health")).json()) as { engine: Record<string, unknown> };
  expect(health.engine.installed).toBe(true); // demo mode has nothing to install
  let installed = false;
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { ...health, mockEngine: false, engine: { ...health.engine, state: "offline", installed } } }),
  );
  await page.goto("/");
  const banner = page.getByTestId("engine-missing");
  await expect(banner).toContainText("it is not in Wavesmith's folder");
  await expect(banner).toContainText("On the computer, type wavesmith stop in Terminal, run the Wavesmith installer again, and then type wavesmith start. To check the setup, type wavesmith doctor.");
  installed = true;
  await page.reload();
  await expect(page.getByText("The music engine is not running.")).toBeVisible();
  // Without opening "How it works".
  await expect(page.getByText("restart Wavesmith in Terminal: wavesmith stop, then wavesmith start.")).toBeVisible();
  await expect(banner).toHaveCount(0);
});

for (const [mode, width] of [
  ["light", 1280],
  ["light", 390],
  ["dark", 1280],
  ["dark", 390],
] as const) {
  test(`the Delete button can be read in the standard look, ${mode} mode, ${width} px`, async ({ browser }) => {
    // Three pixels to the point, so that a stroke of a letter has a solid middle.
    const page = await freshPage(browser, { viewport: { width, height: 844 }, deviceScaleFactor: 3 });
    try {
      await page.addInitScript((m) => localStorage.setItem("theme", m), mode);
      const id = await madeUpSong(page, "Night drive");
      await page.goto(`/library/${id}`);
      const button = page.getByTestId("delete-song");
      await button.scrollIntoViewIfNeeded();
      await expect(page.locator("html")).toHaveClass(new RegExp(mode));

      /** Contrast between the commonest colour and the one furthest from it, as painted. */
      const measure = async () => {
        const png = (await button.screenshot({ animations: "disabled" })).toString("base64");
        return page.evaluate(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          // Inside the button only: past the rounded corners and the border.
          const edge = 12;
          canvas.width = image.width - 2 * edge;
          canvas.height = image.height - 2 * edge;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, -edge, -edge);
          const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const counts = new Map<string, number>();
          for (let i = 0; i < px.length; i += 4) {
            const key = `${px[i]},${px[i + 1]},${px[i + 2]}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          const light = (key: string) => {
            const [r, g, b] = key.split(",").map((v) => {
              const c = Number(v) / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const ratio = (a: string, b: string) => {
            const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
            return (x! + 0.05) / (y! + 0.05);
          };
          const wash = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
          // A colour of the words has to fill more than a stray pixel or two.
          const words = [...counts].filter(([, n]) => n >= 20).map(([key]) => ratio(key, wash));
          return Math.max(...words);
        }, png);
      };
      const rest = await measure();
      await button.hover();
      const pointedAt = await measure();
      test.info().annotations.push({ type: "contrast", description: `${rest.toFixed(2)} and ${pointedAt.toFixed(2)}` });
      expect(rest).toBeGreaterThanOrEqual(4.5);
      expect(pointedAt).toBeGreaterThanOrEqual(4.5);
    } finally {
      await page.context().close();
    }
  });
}

test("the play button can be used while the Saved toast is showing", async ({ page }) => {
  // A toast lives for 4 seconds. On a busy computer that was over before the click, so here its
  // timer never ends: the toast stays, and a toast that covers the button is always noticed.
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) =>
      ms !== undefined && ms > 3000 && ms <= 4000 ? 0 : real(run, ms, ...rest)) as typeof window.setTimeout;
  });
  const id = await madeUpSong(page, "Slow piano ballad, rain on the window, nobody home (take 12)");
  for (const [look, width] of [
    ["wavesmith", 390],
    ["aurora", 390], // a floating player
    ["wavesmith", 700],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/settings");
    await page.getByTestId(`look-${look}`).check();
    await page.goto(`/library/${id}`);
    await page.getByRole("button", { name: "Save changes" }).click();
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Saved" });
    await expect(toast).toBeVisible();
    const player = page.getByTestId("mini-player");
    // Where it comes to rest, not where it slides in from.
    let last = -1;
    await expect
      .poll(async () => {
        const { y } = (await toast.boundingBox())!;
        const still = y === last;
        last = y;
        return still;
      })
      .toBe(true);
    // A click on something that covers the button fails here.
    await player.getByRole("button", { name: "Play", exact: true }).click({ timeout: 5000 });
    await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
    await expect(toast).toBeVisible();
    const box = (await toast.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await player.boundingBox())!.y);
  }
});
