/** Settings and the song page say what a musician needs. The technical facts are one click away. */
import { expect, test, type Page } from "@playwright/test";
import { dismissTourIfPresent, madeUpSong } from "./helpers";

/** The page as it is with these settings. Nothing is saved. */
async function settingsWith(page: Page, more: Record<string, unknown>) {
  await dismissTourIfPresent(page);
  const real = (await (await page.request.get("/api/settings")).json()) as Record<string, unknown>;
  const connection = { ...(real.connection as object), ...(more.connection as object | undefined) };
  await page.route("**/api/settings", (route) => route.fulfill({ json: { ...real, ...more, connection } }));
  await page.goto("/settings");
  await expect(page.getByTestId("connection-settings")).toBeVisible();
}

test("Settings opens with plain words, and the engine's facts behind Details", async ({ page }) => {
  await settingsWith(page, { lastGeneration: { seconds: 92, takes: 2, songSeconds: 30 } });
  await expect(page.getByText("It contacts another one only for what you choose below: a service, a download, or a check for updates.")).toBeVisible();
  await expect(page.getByTestId("last-generation")).toHaveText("1:32 min for 2 songs of 0:30 min");
  await expect(page.getByTestId("engine-details")).toBeHidden();
  await page.locator("details", { has: page.getByTestId("engine-details") }).locator("summary").first().click();
  await expect(page.getByTestId("engine-details")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Danger zone" })).toHaveCount(0);
  await expect(page.getByTestId("backup")).toContainText("There is no sound in it, so it is no backup.");
});

test("without a song made here, Settings gives no time", async ({ page }) => {
  await settingsWith(page, { lastGeneration: null });
  await expect(page.getByTestId("last-generation")).toHaveText("no song made here yet");
});

test("the box for the xAI key is there only for Grok hybrid", async ({ page }) => {
  await settingsWith(page, { connection: { mode: "grok" } });
  await expect(page.getByLabel("xAI API key")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await settingsWith(page, { connection: { mode: "local" } });
  await expect(page.getByLabel("xAI API key")).toHaveCount(0);
});

test("Make it longer is short to read, with the measured time under How it works", async ({ page }) => {
  await dismissTourIfPresent(page);
  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  await page.route("**/api/health", (route) => route.fulfill({ json: { ...health, shortDisk: null } }));
  const id = await madeUpSong(page, "Short", { lyrics: "[verse]\nOne line" });
  await page.goto(`/library/${id}`);
  const panel = page.getByTestId("extend-panel");
  await expect(panel.getByTestId("extend-needs")).not.toContainText("took 7 minutes");
  await expect(panel.getByTestId("extend-measured")).toBeHidden();
  await panel.locator("summary").first().click();
  await expect(panel.getByTestId("extend-measured")).toContainText("took 7 minutes right after a start");
});

test("a demo edit in the queue says that nothing was saved, not 0 takes", async ({ page }) => {
  await dismissTourIfPresent(page);
  await page.route("**/api/jobs", (route) =>
    route.fulfill({
      json: {
        jobs: [
          {
            id: "job-1", type: "generate", label: "Rain", editKind: "repaint", status: "succeeded", progress: 1, stage: null, error: null, songId: null,
            result: { songIds: [], demoUnchanged: true }, createdAt: 1, startedAt: 1, finishedAt: 1,
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByTestId("queue-strip")).toContainText("Demo mode does not change the audio, so nothing new was saved.");
  await expect(page.getByTestId("queue-strip")).not.toContainText("0 takes");
});
