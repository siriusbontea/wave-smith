/**
 * The Guide: every picture that was taken is used, loads, and says what it
 * shows. It can be read when setup is not finished. Nothing is left behind for
 * the other specs: setup and engine states are made-up answers.
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dismissTourIfPresent } from "./helpers";

const PICTURES = Object.keys(
  JSON.parse(fs.readFileSync(path.join("public", "guide", "manifest.json"), "utf8")) as Record<string, unknown>,
).sort();

const LOOKS = ["wavesmith", "classic", "studio", "neon", "analog", "zine", "aurora", "mainstage"];

test("the guide opens from the navigation and every picture loads", async ({ page, baseURL }) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== baseURL) elsewhere.push(request.url());
  });
  await dismissTourIfPresent(page);
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Guide" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("heading", { level: 1, name: "How to use Wavesmith" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: "Guide" })).toHaveAttribute("aria-current", "page");

  const pictures = page.getByTestId("guide-shot").locator("img");
  const shown: string[] = [];
  for (const picture of await pictures.all()) {
    await expect(picture).toHaveAttribute("loading", "lazy");
    await picture.scrollIntoViewIfNeeded();
    const src = (await picture.getAttribute("src")) ?? "";
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { message: src })
      .toBeGreaterThan(0);
    expect((await picture.getAttribute("alt"))?.trim(), src).toBeTruthy();
    shown.push(path.basename(src, ".png"));
  }
  expect(shown.sort()).toEqual(PICTURES);
  expect(elsewhere).toEqual([]);
});

test("every section has a picture and a line in the list at the top", async ({ page }) => {
  await dismissTourIfPresent(page);
  await page.goto("/guide");
  const sections = page.getByTestId("guide-section");
  const ids: (string | null)[] = [];
  for (const section of await sections.all()) {
    const id = await section.getAttribute("id");
    ids.push(`#${id}`);
    expect(await section.getByTestId("guide-shot").count(), `${id}`).toBeGreaterThan(0);
  }
  const lines = page.getByRole("navigation", { name: "On this page" }).getByRole("link");
  expect(await lines.evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(ids);

  await lines.last().click();
  await expect(page.getByRole("heading", { name: "When something goes wrong" })).toBeInViewport();
});

test("the guide and the header fit a 390 px screen in every look", async ({ page }) => {
  await dismissTourIfPresent(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  for (const look of LOOKS) {
    await page.getByTestId(`look-${look}`).check();
    await page.getByRole("banner").getByRole("link", { name: "Guide" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "How to use Wavesmith" })).toBeVisible();
    await expect(page.getByTestId("demo-badge")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), look).toBeLessThanOrEqual(390);
    // One row: the badge sits beside the links, not under them.
    const link = await page.getByRole("banner").getByRole("link", { name: "Guide" }).boundingBox();
    const badge = await page.getByTestId("demo-badge").boundingBox();
    expect(badge!.y, look).toBeLessThan(link!.y + link!.height);
    await page.getByRole("banner").getByRole("link", { name: "Settings" }).click();
  }
});

for (const [state, view, link] of [
  ["is running", { running: true, phase: "weights", percent: 40, etaSeconds: null, message: "Downloading" }, "Read the Guide"],
  [
    "has failed",
    { running: false, phase: "failed", percent: null, etaSeconds: null, message: "Setup stopped before it finished." },
    "How to run the installer again",
  ],
] as const) {
  test(`the guide opens while setup ${state}`, async ({ page }) => {
    await dismissTourIfPresent(page);
    await page.route("**/api/setup", (route) => route.fulfill({ json: view }));
    await page.goto("/");
    await expect(page.getByTestId("setup-screen")).toBeVisible();
    await page.getByRole("link", { name: link }).click();
    await expect(page.getByRole("heading", { level: 1, name: "How to use Wavesmith" })).toBeVisible();
    await expect(page.getByTestId("setup-screen")).toHaveCount(0);
    await expect(page.getByTestId("guide-setup-command")).toContainText("&& ./scripts/install.sh");
    if (!view.running) await expect(page.getByRole("heading", { name: "Run the installer again" })).toBeInViewport();
    // Back to the setup screen, and nothing else was uncovered.
    await page.getByRole("link", { name: "Show setup" }).click();
    await expect(page.getByTestId("setup-screen")).toBeVisible();
  });
}

test("pictures enlarge in the page at 390 px, and close by button and by Escape", async ({ page }) => {
  await dismissTourIfPresent(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/guide");
  const opener = page.getByTestId("guide-shot").getByRole("button", { name: /^Enlarge picture: The Library/ });
  const large = page.getByTestId("guide-large");
  const close = large.getByRole("button", { name: "Close" });

  await opener.click();
  await expect(large).toBeVisible();
  await expect(close).toBeInViewport();
  expect(new URL(page.url()).pathname).toBe("/guide");
  // Real size, and all of it can be reached.
  const picture = large.getByRole("img");
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await picture.evaluate((img: HTMLImageElement) => img.clientWidth / (img.naturalWidth / 2))).toBeCloseTo(1, 1);
  const region = large.getByRole("region");
  const reached = await region.evaluate((el) => {
    el.scrollTo(el.scrollWidth, el.scrollHeight);
    const box = el.querySelector("img")!.getBoundingClientRect();
    return { right: box.right, left: el.scrollLeft };
  });
  expect(reached.left).toBeGreaterThan(0);
  expect(reached.right).toBeLessThanOrEqual(391);
  await expect(close).toBeInViewport();
  await close.click();
  await expect(large).toHaveCount(0);
  await expect(opener).toBeFocused();

  // By keyboard alone.
  await page.keyboard.press("Enter");
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(region).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(large).toHaveCount(0);
  await expect(opener).toBeFocused();

  // The page scrolls again.
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
});

/** The engine on this computer is up, with no model ready. A null name means it gave no answer in time. */
async function engineStarting(page: Page, loadedModel: string | null, jobs: Record<string, unknown>[] = [], booting = false) {
  const health = (await (await page.request.get("/api/health")).json()) as { engine: Record<string, unknown> };
  await page.route("**/api/health", (route) =>
    route.fulfill({
      json: {
        ...health,
        mockEngine: false,
        engine: { ...health.engine, state: "starting", modelsInitialized: false, llmInitialized: false, loadedModel, loadedLmModel: null, booting },
      },
    }),
  );
  await page.route("**/api/jobs", (route) => route.fulfill({ json: { jobs } }));
}

const job = (status: string) => ({
  id: "made-up-job",
  type: "generate",
  label: "Song",
  editKind: null,
  status,
  progress: null,
  stage: null,
  error: status === "failed" ? "It did not work." : null,
  songId: null,
  result: null,
  createdAt: 0,
  startedAt: null,
  finishedAt: null,
});

test("before the models are loaded, the banner says to make the first song", async ({ page }) => {
  await dismissTourIfPresent(page);
  await engineStarting(page, "acestep-v15-turbo");
  await page.goto("/guide");
  const banner = page.getByTestId("engine-starting");
  await expect(banner).toContainText("loads its models when you make the first song");
  await expect(banner).toContainText("press Forge");
  await expect(banner).not.toContainText(/\bwait\b|download|elapsed/i);
  await banner.getByRole("link", { name: "Create" }).click();
  await page.getByTestId("prompt-input").fill("first song");
  await expect(page.getByTestId("forge")).toBeEnabled();
  await page.getByTestId("start-over").click();
});

test("while a song is on its way, the banner does not ask for another", async ({ page }) => {
  await dismissTourIfPresent(page);
  const jobs = [job("queued")];
  await engineStarting(page, "acestep-v15-turbo", jobs);
  await page.goto("/");
  for (const status of ["queued", "running"]) {
    jobs[0] = job(status);
    await page.reload();
    await expect(page.getByTestId("engine-loading")).toContainText("loading its models for your song");
    await expect(page.getByTestId("engine-loading")).toContainText("nothing else to do");
    await expect(page.getByTestId("engine-loading")).not.toContainText("Forge");
    await expect(page.getByTestId("engine-starting")).toHaveCount(0);
  }
  // It did not work out, so the next step is Forge again. No reload: the banner notices.
  jobs[0] = job("failed");
  await expect(page.getByTestId("engine-starting")).toContainText("If Forge fails, restart Wavesmith");
  await expect(page.getByTestId("engine-loading")).toHaveCount(0);
});

test("an engine that is not up yet is not called stopped, and Forge can be pressed", async ({ page }) => {
  await dismissTourIfPresent(page);
  await engineStarting(page, null, [], true);
  await page.goto("/");
  const banner = page.getByTestId("engine-booting");
  await expect(banner).toContainText("The music engine is starting.");
  await expect(banner).toContainText("You can already press Forge");
  await expect(banner).not.toContainText(/restart|wavesmith stop/);
  await expect(page.getByTestId("engine-silent")).toHaveCount(0);
  await page.getByTestId("prompt-input").fill("first song");
  await expect(page.getByTestId("forge")).toBeEnabled();
  await page.getByTestId("start-over").click();
});

test("an engine that is not answering is not called normal", async ({ page }) => {
  await dismissTourIfPresent(page);
  // Also with a song on its way: that one may be stuck.
  await engineStarting(page, null, [job("running")]);
  await page.goto("/");
  const banner = page.getByTestId("engine-silent");
  await expect(banner).toContainText("busy or not answering");
  await expect(banner).toContainText("wavesmith stop, then wavesmith start");
  await expect(banner).not.toContainText(/normal|Forge\b/);
  await expect(page.getByTestId("engine-starting")).toHaveCount(0);
  await expect(page.getByTestId("engine-loading")).toHaveCount(0);
});

test("without an answer from the app, the banner shows the command", async ({ page }) => {
  await dismissTourIfPresent(page);
  await page.route("**/api/health", (route) => route.abort());
  await page.goto("/guide");
  const banner = page.getByRole("status").filter({ hasText: "Couldn't reach Wavesmith." });
  await expect(banner.getByText("wavesmith start", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("a paired phone is not shown the folder of this computer", async ({ page }) => {
  const folder = path.basename(process.cwd());
  await dismissTourIfPresent(page);
  await page.goto("/guide");
  await expect(page.getByTestId("guide-setup-command")).toContainText(folder);

  // What the phone door adds to a phone's request, without opening the door.
  const dataDir = fs.readFileSync(path.join(os.tmpdir(), "wavesmith-e2e-datadir"), "utf8").trim();
  const secret = fs.readFileSync(path.join(dataDir, "phone-gateway-secret"), "utf8").split("\n")[1]!;
  await page.setExtraHTTPHeaders({ "x-wavesmith-gateway": secret });
  const answer = await page.goto("/guide");
  await expect(page.getByTestId("guide-setup-command")).toHaveText("./scripts/install.sh");
  await expect(page.getByText("In Wavesmith’s folder, type this line and press Return:")).toBeVisible();
  expect((await answer!.text()).includes(folder)).toBe(false);
});
