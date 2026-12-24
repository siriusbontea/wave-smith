/**
 * Mark the first-run tour as seen via the API, then reload.
 *
 * The reload matters: specs call this AFTER page.goto(), by which time the
 * page has already read "tour not seen" and is drawing the overlay. Without
 * it, whichever spec ran first against a fresh database had every click
 * swallowed by the tour and timed out.
 */
import { Page } from "@playwright/test";

export async function dismissTourIfPresent(page: Page) {
  await page.request.patch("/api/settings", {
    data: { onboardingComplete: true },
    headers: { "Content-Type": "application/json" },
  });
  await page.reload();
}
