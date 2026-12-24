/**
 * e2e/setup-and-settings.spec.ts — first-run setup, the writer and engine
 * choices in Settings, the Guide, and the local-only request guard.
 * Demo mode throughout: nothing is downloaded and no service is contacted.
 */
import { expect, test } from "@playwright/test";
import { dismissTourIfPresent } from "./helpers";

test("first run: welcome → setup steps → first song", async ({ page }) => {
  await page.request.patch("/api/settings", { data: { onboardingComplete: false } });
  await page.goto("/");
  await expect(page.getByTestId("onboarding-tour")).toBeVisible();
  await page.getByTestId("tour-setup").click();

  // Step 1 describes this computer.
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByTestId("system-summary")).toContainText("GB");
  await page.getByTestId("setup-next").click();

  // Step 2 offers the engine's three planning models.
  await expect(page.getByTestId("engine-lm-acestep-5Hz-lm-1.7B")).toBeVisible();
  await page.getByTestId("setup-next").click();

  // Step 3 recommends a writing model and shows the other choices.
  await expect(page.getByTestId("writer-recommendation")).toContainText("GB download");
  await expect(page.getByTestId("writer-grok")).toContainText("Connect Grok (uses the Grok CLI)");
  await page.getByTestId("setup-next").click();

  await page.getByTestId("setup-finish").click();
  await expect(page.getByTestId("prompt-input")).toBeVisible();
  // Setup is remembered: the welcome card does not come back.
  await page.reload();
  await expect(page.getByTestId("prompt-input")).toBeVisible();
  await expect(page.getByTestId("onboarding-tour")).toHaveCount(0);
});

test("settings: choose a lyric writer, and a saved key is never shown again", async ({ page }) => {
  await page.goto("/settings");
  await dismissTourIfPresent(page);
  await expect(page.getByTestId("writer-local")).toHaveAttribute("aria-checked", "true");

  await page.getByTestId("writer-off").click();
  await expect(page.getByTestId("writer-off")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("writer-api").click();
  await expect(page.getByTestId("writer-api")).toHaveAttribute("aria-checked", "true");

  const KEY = "sk-e2e-never-shown-again-7391";
  await page.getByTestId("key-input-xai").fill(KEY);
  await page.getByTestId("key-save-xai").click();
  await expect(page.getByTestId("key-input-xai")).toHaveValue("");
  await expect(page.getByTestId("key-input-xai")).toHaveAttribute("placeholder", /…7391/);
  expect(await page.content()).not.toContain(KEY);
  const providers = await (await page.request.get("/api/providers")).text();
  expect(providers).not.toContain(KEY);

  // Leave things as they were for the other specs.
  await page.request.delete("/api/providers/secrets", { data: { name: "xai" } });
  await page.getByTestId("writer-local").click();
  await expect(page.getByTestId("writer-local")).toHaveAttribute("aria-checked", "true");
});

test("settings: hosted music engines are optional, labelled and off by default", async ({ page }) => {
  await page.goto("/settings");
  await dismissTourIfPresent(page);
  await expect(page.getByTestId("engine-local")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("engine-elevenlabs")).toContainText("Experimental");
  await expect(page.getByTestId("engine-lyria")).toContainText("Experimental");
});

test("create: a half-written song survives leaving the page", async ({ page }) => {
  await page.goto("/");
  await dismissTourIfPresent(page);
  await page.getByTestId("prompt-input").fill("a waltz for a lighthouse keeper");
  await page.getByTestId("advanced-tab").click();
  await page.getByTestId("lyrics-input").fill("[Verse]\nThe lamp turns slow");

  await page.goto("/library");
  await page.goto("/");
  await expect(page.getByTestId("prompt-input")).toHaveValue("a waltz for a lighthouse keeper");
  await expect(page.getByTestId("lyrics-input")).toHaveValue("[Verse]\nThe lamp turns slow");
});

test("create: Improve description rewrites the idea and Undo restores it", async ({ page }) => {
  await page.goto("/");
  await dismissTourIfPresent(page);
  await page.getByTestId("prompt-input").fill("sad robot song");
  await page.getByTestId("improve-description").click();
  await expect(page.getByTestId("prompt-input")).toHaveValue(/sad robot song, .+/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("prompt-input")).toHaveValue("sad robot song");
});

test("song page: title ideas, and opening another song does not stop the music", async ({ page }) => {
  await page.goto("/");
  await dismissTourIfPresent(page);
  await page.getByTestId("prompt-input").fill("two takes for the player test");
  await page.getByTestId("forge").click();
  await expect(page.getByTestId("job-succeeded").first()).toBeVisible({ timeout: 15_000 });

  await page.goto("/library");
  await page.getByTestId("play-button").first().click();
  const playerLink = page.getByTestId("mini-player").locator("a");
  const playingHref = await playerLink.getAttribute("href");

  // Open the OTHER take's page: the first one stays in the player.
  await page.getByTestId("song-item").nth(1).click();
  await expect(page.getByTestId("song-view")).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`${playingHref}$`));
  await expect(page.getByTestId("other-song-playing")).toBeVisible();
  await expect(playerLink).toHaveAttribute("href", playingHref!);

  await page.getByTestId("suggest-titles").click();
  await expect(page.getByTestId("title-ideas").getByRole("button")).toHaveCount(5);
  await page.getByTestId("title-ideas").getByRole("button").first().click();
  await expect(page.locator("#title")).toHaveValue(/Nights$/);
});

test("guide: opens from the menu with its pictures", async ({ page }) => {
  await page.goto("/");
  await dismissTourIfPresent(page);
  await page.getByRole("link", { name: "Guide" }).click();
  await expect(page.getByRole("heading", { name: "Guide", level: 1 })).toBeVisible();
  await expect(page.locator("#troubleshooting")).toBeVisible();
  const pictures = page.locator("figure img");
  expect(await pictures.count()).toBeGreaterThan(5);
  // The first picture really loads (not a broken image).
  await expect
    .poll(() => pictures.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
});

test("requests from another website are refused", async ({ request }) => {
  const forged = await request.post("/api/generate", {
    headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
    data: { prompt: "should never be made" },
  });
  expect(forged.status()).toBe(403);

  const crossSite = await request.patch("/api/providers", {
    headers: { "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" },
    data: { lyricsProvider: "off" },
  });
  expect(crossSite.status()).toBe(403);

  const wrongHost = await request.get("/api/health", { headers: { Host: "attacker.example" } });
  expect(wrongHost.status()).toBe(403);
});
