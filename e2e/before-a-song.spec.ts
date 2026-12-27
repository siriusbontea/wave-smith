/**
 * What the page says before a song is made on this computer: the startup disk is
 * short, or the lyrics are too long for 30 seconds. Both only inform. The server
 * runs in demo mode, so what a real computer answers is served by page.route.
 */
import { expect, type Page, test } from "@playwright/test";
import { dismissTourIfPresent, madeUpSong } from "./helpers";

async function shortDisk(page: Page, freeGb: number, forSong: boolean) {
  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  await page.route("**/api/health", (route) => route.fulfill({ json: { ...health, shortDisk: { memoryGb: 32, freeGb, forSong } } }));
}

test.beforeEach(async ({ page }) => dismissTourIfPresent(page));

test("a short startup disk is said with its figures, and Forge still works", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("forge")).toBeVisible();
  await expect(page.getByTestId("short-disk")).toHaveCount(0);
  await shortDisk(page, 21, true);
  await page.reload();
  await expect(page.getByTestId("short-disk")).toContainText("The startup disk has 21 GB free, and this computer has 32 GB of memory.");
  await expect(page.getByTestId("short-disk")).toContainText("You can still press Forge.");
  let asked = 0;
  await page.route("**/api/generate", (route) => {
    asked += 1;
    return route.fulfill({ status: 202, json: { jobId: "none", merged: false } });
  });
  await page.getByTestId("prompt-input").fill("piano");
  await page.getByTestId("forge").click();
  await expect.poll(() => asked).toBe(1);
});

test("a short startup disk is said beside Make it longer, with what that needed", async ({ page }) => {
  await shortDisk(page, 42, false);
  const id = await madeUpSong(page, "Short", { lyrics: "[verse]\nOne line" });
  await page.goto(`/library/${id}`);
  const panel = page.getByTestId("extend-panel");
  await expect(panel.getByTestId("extend-needs")).toContainText("took 7 minutes right after a start");
  await expect(panel.getByTestId("short-disk")).toContainText("You can still press Make it longer.");
  // Room for a section, so no warning there.
  await expect(page.getByTestId("short-disk")).toHaveCount(1);
  await expect(panel.getByTestId("extend-song")).toBeEnabled();
});

test("a paired phone is told that the computer is short, without its figures", async ({ page }) => {
  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  await page.route("**/api/health", (route) => route.fulfill({ json: { ...health, shortDisk: { forSong: true } } }));
  await page.goto("/");
  const warning = page.getByTestId("short-disk");
  await expect(warning).toContainText("The computer that makes the songs is short of free space on its startup disk.");
  await expect(warning).not.toContainText("this computer");
  await expect(warning).not.toContainText("undefined");
});

test("lines that were not heard are marked as estimates, and the note says so", async ({ page }) => {
  const line = (text: string, startS: number, endS: number, estimated?: true) => ({
    text, startS, endS, words: text.split(" ").map((word) => ({ text: word, startS, endS })), ...(estimated ? { estimated } : {}),
  });
  const song = (guess?: true) => ({
    lyrics: "[verse]\nOne line\nTwo lines\n[chorus]\nThree lines", lrc: "x",
    lyricTimings: { source: "aligned", lines: [line("One line", 1, 3), line("Two lines", 3, 5, guess), line("Three lines", 5, 8)] },
  });
  const id = await madeUpSong(page, "Heard", song(true));
  await page.goto(`/library/${id}`);
  const timeline = page.getByTestId("section-timeline");
  await expect(timeline).toContainText("Cuts follow the timed vocal, except at lines marked “estimated”");
  await expect(timeline.getByTestId("line-estimated")).toHaveCount(1);
  await expect(timeline.getByRole("listitem").filter({ hasText: "Two" }).filter({ hasText: "estimated" }).first()).toBeVisible();
  await expect(page.getByText("1 of 3 lines were not heard clearly")).toBeVisible();
  await madeUpSong(page, "Heard", song());
  await page.reload();
  await expect(timeline).toContainText("Cuts follow the timed vocal.");
  await expect(timeline.getByTestId("line-estimated")).toHaveCount(0);
});

test("six lines in 30 seconds get a note, and other lengths do not", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("lyrics-input").fill("[verse]\none\ntwo\nthree\n[chorus]\nfour\nfive\nsix");
  await expect(page.getByTestId("too-many-lines")).toHaveCount(0);
  const length = async (name: string) => {
    await page.locator("#duration-simple").click();
    await page.getByRole("option", { name }).click();
  };
  await length("30 seconds");
  await expect(page.getByTestId("too-many-lines")).toContainText("These lyrics have 6 lines");
  await length("1 minute");
  await expect(page.getByTestId("too-many-lines")).toHaveCount(0);
});

test("a job that is loading models has a Stop on the song page, and a begun one says why not", async ({ page }) => {
  const id = await madeUpSong(page, "Longer", { lyrics: "[verse]\nOne line" });
  const job = {
    id: "job-1", type: "generate", label: "Longer", editKind: "extend", status: "running", progress: 0, stage: "Loading",
    error: null, canStop: true, songId: id, result: null, createdAt: 1, startedAt: 1, finishedAt: null,
  };
  await page.route("**/api/jobs", (route) => route.fulfill({ json: { jobs: [job] } }));
  let stopped = "";
  await page.route("**/api/jobs/*/stop", (route) => {
    stopped = route.request().url();
    return route.fulfill({ status: 202, json: { stopping: job.id } });
  });
  await page.goto(`/library/${id}`);
  const progress = page.getByTestId("edit-job-progress");
  await progress.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => stopped).toContain("/api/jobs/job-1/stop");
  job.canStop = false;
  await expect(progress.getByTestId("job-no-stop")).toBeVisible();
  await progress.getByRole("button", { name: "About stopping a song" }).click();
  await expect(page.getByTestId("info-tip")).toContainText("has no way to give up a song it has begun");
});
