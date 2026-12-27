import { expect, Page } from "@playwright/test";

/**
 * Dismiss the first-run onboarding overlay via API (reliable in parallel e2e).
 * An open page may have read the old setting already, and the overlay then
 * covers every button. Loading it again reads the new one.
 */
export async function dismissTourIfPresent(page: Page) {
  await page.request.patch("/api/settings", {
    data: { onboardingComplete: true },
    headers: {
      "Content-Type": "application/json",
      "x-wavesmith-request": "1",
      Origin: "http://127.0.0.1:3100",
    },
  });
  if (page.url() !== "about:blank") await page.reload();
}

/**
 * The suite shares one library, and the queue strip keeps the last two finished
 * jobs. Clear them on an open Create page, so the next finished row can only be
 * the job the test forges.
 */
export async function clearFinishedJobs(page: Page) {
  const listJobs = async () => {
    const res = await page.request.get("/api/jobs");
    return ((await res.json()) as { jobs: { status: string }[] }).jobs;
  };
  await expect
    .poll(async () => (await listJobs()).filter((job) => ["queued", "running"].includes(job.status)).length)
    .toBe(0);
  if ((await listJobs()).length === 0) return;
  await page.getByRole("button", { name: "Clear finished" }).click();
  await expect(page.getByTestId("queue-strip")).toHaveCount(0);
}

/**
 * Serves a song that is not in the library, so no finished job is left in the
 * queue the other specs read. Saving it answers with the same song. Returns its id.
 */
export async function madeUpSong(page: Page, title: string, more: Record<string, unknown> = {}): Promise<string> {
  const id = "made-up-song";
  const song = {
    id,
    title,
    prompt: "night drive",
    lyrics: null,
    tags: [],
    bpm: null,
    keyScale: null,
    timeSignature: null,
    durationS: 10,
    seed: null,
    model: "demo",
    variationGroupId: id,
    audioPath: `${id}/master.mp3`,
    lrc: null,
    qualityScore: null,
    artSeed: id,
    favorite: false,
    createdAt: 0,
    ...more,
  };
  await page.route(`**/api/songs/${id}`, (route) => route.fulfill({ json: song }));
  await page.route(`**/api/audio/${id}/**`, (route) =>
    route.fulfill({ path: "public/demo-clip.mp3", contentType: "audio/mpeg" }),
  );
  return id;
}
