/**
 * e2e/this-computer.spec.ts — Settings → Engine → "This computer".
 * The server runs in demo mode. What a real computer would answer is served by
 * page.route, so nothing is stored and nothing is downloaded.
 */
import { expect, type Page, test } from "@playwright/test";
import type { SystemReport } from "../lib/setup/recommend";
import { dismissTourIfPresent } from "./helpers";

const SMALL = "acestep-5Hz-lm-0.6B";
const STANDARD = "acestep-5Hz-lm-1.7B";
const LARGE = "acestep-5Hz-lm-4B";

const LINE = "To get it, open Terminal and type wavesmith stop. Then paste this line and press Return: cd ~/Wavesmith && ./scripts/install.sh";

/** The demo answer, turned into the one of a Mac with an engine. */
async function pretend(page: Page, change: (report: SystemReport) => void): Promise<{ sent: unknown[]; report: SystemReport }> {
  const report = (await (await page.request.get("/api/system")).json()) as SystemReport;
  report.demo = false;
  Object.assign(report.engine, { source: "engine", installed: true, usableGb: 25, recommended: LARGE, suggested: STANDARD, reason: "The music engine checked this computer.", inUse: "Standard (1.7B) is loaded now.", loaded: "acestep-5Hz-lm-1.7B" });
  for (const model of report.planning.models) model.state = model.name === LARGE ? "missing" : "ready";
  report.writer.ollama = "running";
  change(report);
  // Like the server, the fake changes its state before it answers.
  const sent: unknown[] = [];
  await page.route("**/api/system", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: report });
    const body = route.request().postDataJSON() as { planningModel: string };
    sent.push(body);
    report.planning.next = { model: body.planningModel, note: null, stop: null };
    return route.fulfill({ json: { next: report.planning.next, warning: null } });
  });
  await page.route("**/api/system/download", (route) => {
    const body = route.request().postDataJSON() as { action: string };
    sent.push(body);
    const view = { kind: "planning" as const, model: LARGE, label: "Large (4B)", completedBytes: 2.1e9, totalBytes: 8.4e9 };
    report.download =
      body.action === "start"
        ? { ...view, state: "running", message: null }
        : { ...view, state: "cancelled", message: "Cancelled. What has arrived is still on the disk." };
    if (body.action === "remove") report.download = null;
    Object.assign(report.planning.models[2]!, body.action === "remove" ? { state: "missing", bytesOnDisk: 0 } : { state: "partial", bytesOnDisk: 2.1e9 });
    return route.fulfill({ status: body.action === "start" ? 202 : 200, json: { download: report.download } });
  });
  return { sent, report };
}

test.beforeEach(async ({ page }) => dismissTourIfPresent(page));

test("demo mode says so, and offers no download", async ({ page }) => {
  await page.goto("/settings#this-computer");
  const part = page.getByTestId("this-computer");
  await expect(part).toContainText("Demo mode did not look at the music engine, Ollama or the disk.");
  await expect(part).toContainText("Demo mode loads no model.");
  await expect(part.getByText("Estimate", { exact: true })).toBeVisible();
  await expect(part.getByRole("button")).toHaveCount(0);
  await expect(part).toBeInViewport();
});

test("a model can be chosen, and a missing one downloaded and cancelled", async ({ page }) => {
  const { sent } = await pretend(page, () => {});
  await page.goto("/settings");
  const part = page.getByTestId("this-computer");
  await expect(part.getByText("Estimate", { exact: true })).toHaveCount(0);
  await part.getByRole("button", { name: "Use Small (0.6B)" }).click();
  await expect(page.getByTestId("planning-status")).toContainText("Small (0.6B) takes over the next time the music engine loads its models");

  const large = page.getByTestId(`planning-${LARGE}`);
  // The engine names Large. Wavesmith has not finished a song with it.
  await expect(page.getByTestId("planning-advice")).toContainText("Suggested planning model: Standard (1.7B)");
  await expect(large).not.toContainText("Suggested");
  await large.getByRole("button", { name: "Download" }).click();
  await expect(large.getByRole("progressbar", { name: "Downloading Large (4B)" })).toHaveAttribute("aria-valuenow", "25");
  await expect(large).toContainText("Downloading: 2.1 GB of 8.4 GB");
  page.once("dialog", (dialog) => void dialog.accept());
  await large.getByRole("button", { name: "Cancel" }).click();
  await expect(large).toContainText("Cancelled. What has arrived is still on the disk.");
  expect(sent).toEqual([{ planningModel: SMALL }, { action: "start", planningModel: LARGE }, { action: "cancel" }]);
});

test("Cancel and Remove files each asks first, with the size, and declining changes nothing", async ({ page }) => {
  const { sent } = await pretend(page, () => {});
  await page.goto("/settings");
  const large = page.getByTestId(`planning-${LARGE}`);
  /** Clicks, answers the question, and returns its text. */
  const ask = async (button: string, accept: boolean): Promise<string> => {
    const asked = page.waitForEvent("dialog");
    const click = large.getByRole("button", { name: button }).click();
    const dialog = await asked;
    await (accept ? dialog.accept() : dialog.dismiss());
    await click;
    return dialog.message();
  };
  await large.getByRole("button", { name: "Download" }).click();
  await expect(large.getByRole("progressbar")).toBeVisible();

  const cancel = await ask("Cancel", false);
  expect(cancel).toContain("2.1 GB of 8.4 GB has arrived");
  expect(cancel).toContain("To get this model later, download again");
  await page.waitForTimeout(300);
  await expect(large.getByRole("progressbar")).toBeVisible();
  expect(sent).toEqual([{ action: "start", planningModel: LARGE }]);
  await ask("Cancel", true);
  await expect(large).toContainText("Unfinished: 2.1 GB of files on the disk.");

  const remove = await ask("Remove files (2.1 GB)", false);
  expect(remove).toContain("This deletes 2.1 GB.");
  expect(remove).toContain("all 8.4 GB have to be downloaded again");
  await page.waitForTimeout(300);
  await expect(large).toContainText("Unfinished: 2.1 GB of files on the disk.");
  expect(sent.slice(1)).toEqual([{ action: "cancel" }]);
  await ask("Remove files (2.1 GB)", true);
  await expect(large).toContainText("Not on this computer.");
  expect(sent.slice(2)).toEqual([{ action: "remove", planningModel: LARGE }]);
});

test("a selected model that is too large has its own warning, and there is a way back", async ({ page }) => {
  const { sent } = await pretend(page, (report) => {
    Object.assign(report.engine, { recommended: SMALL, suggested: null });
    report.planning.models[1]!.larger = true;
  });
  await page.goto("/settings");
  const standard = page.getByTestId("planning-acestep-5Hz-lm-1.7B");
  await expect(standard).toContainText("Selected, but larger than the engine suggests for this computer. It may be slow, or the engine may fail to load it. If that happens, choose Small (0.6B).");
  await page.getByRole("button", { name: "Use Small (0.6B)" }).click();
  await expect(standard).toContainText("This model is larger than the engine suggests");
  await standard.getByRole("button", { name: "Use Standard (1.7B)" }).click();
  await expect(standard).toContainText("Selected, but larger");
  expect(sent).toEqual([{ planningModel: SMALL }, { planningModel: "acestep-5Hz-lm-1.7B" }]);
});

test("a fallback, a stop and a computer without a suggestion are said in words", async ({ page }) => {
  const { report } = await pretend(page, (r) => {
    r.planning.next = { model: SMALL, note: "The files of Standard (1.7B) are missing or cut short, so Small (0.6B) is used instead.", stop: null };
    Object.assign(r.engine, { noneSuggested: true, recommended: SMALL, suggested: null });
  });
  await page.goto("/settings");
  await expect(page.getByTestId("planning-status")).toContainText("so Small (0.6B) is used instead.");
  await expect(page.getByTestId("planning-advice")).toContainText("No planning model is suggested. The lightest is Small (0.6B).");
  await expect(page.getByTestId("this-computer")).not.toContainText("Suggested");
  report.planning.next = { model: null, note: null, stop: `Standard (1.7B) is not on this computer. ${LINE}` };
  report.planning.models[1]!.state = "missing";
  report.setupCommand = "cd ~/Wavesmith && ./scripts/install.sh";
  await expect(page.getByTestId("planning-status")).toContainText(LINE, { timeout: 15_000 });
  await expect(page.getByTestId("planning-acestep-5Hz-lm-1.7B")).toContainText(`Not on this computer. ${LINE}`);
});

test("a choice shows at once, and an older answer does not undo it", async ({ page }) => {
  const { report } = await pretend(page, () => {});
  await page.goto("/settings");
  const status = page.getByTestId("planning-status");
  await expect(status).toHaveText("Standard (1.7B) is loaded now.");

  // From here on the report is slow, as with a busy engine: the poll under way
  // holds the old state, and later ones never answer.
  const old = structuredClone(report);
  let answerOldPoll: (() => Promise<void>) | undefined;
  await page.route("**/api/system", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    answerOldPoll ??= () => route.fulfill({ json: old });
  });
  await expect.poll(() => answerOldPoll !== undefined, { timeout: 15_000 }).toBe(true);
  await page.getByRole("button", { name: "Use Small (0.6B)" }).click();
  await expect(status).toContainText("Small (0.6B) takes over the next time");
  await answerOldPoll!();
  await page.waitForTimeout(500);
  await expect(status).toContainText("Small (0.6B) takes over the next time");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an unfinished model is not offered for use, and a refused one not for download", async ({ page }) => {
  await pretend(page, (report) => {
    Object.assign(report.planning.models[0]!, { state: "partial", bytesOnDisk: 5e8 });
    report.planning.models[2]!.downloadRefusal = "Not offered for download: the music engine says this computer has too little memory for Large (4B).";
  });
  await page.goto("/settings");
  const small = page.getByTestId(`planning-${SMALL}`);
  await expect(small).toContainText("Unfinished: 0.5 GB of files on the disk.");
  await expect(small.getByRole("button")).toHaveText(["Download again", "Remove files (0.5 GB)"]);
  const large = page.getByTestId(`planning-${LARGE}`);
  await expect(large).toContainText("too little memory for Large (4B)");
  await expect(large.getByRole("button")).toHaveCount(0);
});

test("the setup page leads there", async ({ page }) => {
  await page.route("**/api/setup", (route) =>
    route.fulfill({ json: { running: true, phase: "weights", percent: 40, message: "Downloading" } }),
  );
  await page.goto("/");
  await page.getByTestId("setup-this-computer").click();
  await expect(page).toHaveURL(/\/settings#this-computer$/);
  await expect(page.getByTestId("this-computer")).toBeInViewport();
});
