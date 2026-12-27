/**
 * What a page says about the app comes from the running app, and a paired phone can
 * finish the tour, although it may not change the computer's settings.
 */
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dismissTourIfPresent } from "./helpers";

test("the title line follows the running app, not the build", async ({ page }) => {
  await dismissTourIfPresent(page);
  const line = page.getByTestId("create-title-line");
  // The same build, and an app that runs in demo mode.
  await page.goto("/");
  await expect(line).toHaveText("Demo mode plays a short sample clip. It does not generate a new song.");
  // Nothing of it is in the page as it was built.
  const built = await (await page.request.get("/")).text();
  expect(built).toContain("Describe your song");
  expect(built).not.toMatch(/Demo mode plays a short sample clip|Forge a full track/);

  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  await page.route("**/api/health", (route) => route.fulfill({ json: { ...health, mockEngine: false } }));
  await page.reload();
  await expect(line).toHaveText("Forge a full track, then open it in the library.");
});

async function setTourDone(page: Page, done: boolean) {
  const answer = await page.request.patch("/api/settings", {
    data: { onboardingComplete: done },
    headers: { "Content-Type": "application/json", "x-wavesmith-request": "1", Origin: "http://127.0.0.1:3100" },
  });
  expect(answer.ok()).toBe(true);
}

test("the tour can be finished on a phone, and stays finished there", async ({ page }) => {
  await setTourDone(page, false);
  try {
    // What the phone door adds to a phone's request, without opening the door.
    const dataDir = fs.readFileSync(path.join(os.tmpdir(), "wavesmith-e2e-datadir"), "utf8").trim();
    // The app writes the secret when it first looks at a request.
    await page.goto("/guide");
    const secret = fs.readFileSync(path.join(dataDir, "phone-gateway-secret"), "utf8").split("\n")[1]!;
    await page.setExtraHTTPHeaders({ "x-wavesmith-gateway": secret });
    const refused: string[] = [];
    page.on("response", (response) => {
      if (response.status() === 403) refused.push(response.url());
    });
    await page.goto("/");
    const tour = page.getByTestId("onboarding-tour");
    await expect(tour).toBeVisible();
    await page.getByTestId("tour-next").click();
    await expect(tour).toContainText("Step 2 of 4");
    await page.getByTestId("tour-next").click();
    await page.getByTestId("tour-next").click();
    await page.getByTestId("tour-finish").click();
    await expect(tour).toHaveCount(0);

    // The next visit: the settings have arrived, and no tour covers the page.
    const arrived = page.waitForResponse("**/api/settings");
    await page.goto("/");
    await arrived;
    const seen = await page.request.get("/api/settings", { headers: { "x-wavesmith-gateway": secret } });
    // The computer's own setting did not change.
    expect(await seen.json()).toMatchObject({ client: "phone", settings: { onboarding_complete: "0" } });
    await page.getByTestId("prompt-input").fill("a song from the phone");
    await page.getByTestId("start-over").click();
    await expect(tour).toHaveCount(0);
    expect(refused).toEqual([]);
  } finally {
    await setTourDone(page, true);
  }
});
