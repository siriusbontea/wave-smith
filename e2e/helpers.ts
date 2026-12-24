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
