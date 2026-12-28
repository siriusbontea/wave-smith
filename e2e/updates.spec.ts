/**
 * The Updates card in Settings, and what the other pages say about an update. A stand-in answers for
 * /api/update, so no test asks another site, runs the wavesmith command or updates anything.
 * tests/app-update.test.ts has the routes themselves.
 */
import { expect, test, type Page } from "@playwright/test";
import { UPDATE_NAMES, type UpdateName } from "../cli/update-names";
import type { UpdateView } from "../lib/update/view";
import { dismissTourIfPresent } from "./helpers";

const FRESH: UpdateView = {
  build: null,
  version: { number: "0.1.0", date: "2026-12-01", commit: "a".repeat(40) },
  place: { name: "github.com", local: false },
  answer: null,
  checking: false,
  unfinished: null,
  running: null,
  outcome: null,
  blocked: null,
  downloading: false,
  daily: { on: false, blocked: null },
};
const answer = (status: NonNullable<UpdateView["answer"]>["status"], name: UpdateName | "from-next-year", message = "") => ({ at: Date.now(), status, name, date: "2026-12-20", message, old: false });
const newer = () => answer("newer", "newer", "A newer version is available, from 2026-12-20.\nTo get it: wavesmith update");

interface StandIn {
  view: UpdateView;
  /** What the command would answer to a click on Check for updates. */
  found: UpdateView["answer"];
  /** Nobody answers, as while the update has stopped Wavesmith. */
  away: boolean;
  asked: number;
  started: number;
  /** Why the start is refused. */
  refusal: { name: string; message: string } | null;
}

async function settingsWith(page: Page, more: Partial<UpdateView> = {}): Promise<StandIn> {
  const stand: StandIn = { view: { ...FRESH, ...more }, found: null, away: false, asked: 0, started: 0, refusal: null };
  await dismissTourIfPresent(page);
  await page.route(/\/api\/update(\/\w+)?$/, async (route) => {
    if (stand.away) return route.abort("connectionrefused");
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/check")) {
      stand.asked += 1;
      stand.view = { ...stand.view, answer: stand.found };
    } else if (path.endsWith("/start")) {
      if (stand.refusal) {
        // The command writes a refusal into its note too.
        if (stand.refusal.message) stand.view = { ...stand.view, ...ended("failed", stand.refusal.name, stand.refusal.message) };
        return route.fulfill({ status: 409, json: { error: "", refusal: stand.refusal } });
      }
      stand.started += 1;
      stand.view = { ...stand.view, running: { startedAt: new Date().toISOString(), step: null } };
      return route.fulfill({ status: 202, json: { started: true } });
    }
    return route.fulfill({ json: stand.view });
  });
  await page.goto("/settings");
  await expect(page.getByTestId("update-check")).toBeVisible();
  return stand;
}

const card = (page: Page) => page.getByTestId("updates");

/** Nothing that can be seen asks for a line to be typed. It is behind a closed line, if anywhere. */
async function nothingToType(page: Page) {
  expect(await card(page).innerText()).not.toMatch(/wavesmith (start|stop|status|update|logs|doctor)|Terminal|(^| )(git|cd|kill|lsof) |Control-C|Fix:|\.env|data\//m);
}
const COMMAND_SAID = "Details: what the wavesmith command said";
/** What answers after an update is another build than the one that the page came from. */
const NEW_BUILD = { build: "the-new-build" };
const ended = (status: "updated" | "went-back" | "failed", name: string, message: string, more: Partial<NonNullable<UpdateView["outcome"]>> = {}): Partial<UpdateView> => ({
  running: null,
  outcome: { startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), status, name, failed: null, message, log: [], ...more },
});

test("offers a newer version after one click, and starts it after one confirmation", async ({ page }) => {
  const stand = await settingsWith(page);
  await expect(page.getByTestId("update-version")).toHaveText(/^Wavesmith 0\.1\.0, from .*2026$/);
  await expect(page.getByTestId("update-asks")).toHaveText("Asks github.com whether a newer Wavesmith exists. Nothing about you or your songs is sent.");
  await expect(card(page)).not.toContainText("aaaaaaa", { useInnerText: true });
  expect(stand.asked).toBe(0);

  stand.found = newer();
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-offer")).toContainText(/A newer version is available, from .*2026\./);
  await nothingToType(page);
  expect([stand.asked, stand.started]).toEqual([1, 0]);

  // By keyboard alone. Not now leads back, and nothing has started.
  await page.getByTestId("update-start").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("update-confirm")).toContainText("Wavesmith stops for a few minutes and comes back by itself. Your songs and settings stay.");
  await expect(page.getByTestId("update-yes")).toBeFocused();
  await page.getByRole("button", { name: "Not now" }).click();
  expect(stand.started).toBe(0);
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  await expect(page.getByTestId("update-progress")).toContainText("Wavesmith is being updated.");
  expect(stand.started).toBe(1);
  await expect(page.getByTestId("update-check")).toHaveCount(0);
});

test("says when Wavesmith is up to date", async ({ page }) => {
  const stand = await settingsWith(page);
  stand.found = answer("current", "up-to-date", "Wavesmith is up to date.");
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-answer")).toHaveText(/^Wavesmith is up to date\.Checked today at \d.*\.$/);
  await nothingToType(page);

  // Days later, and nobody has asked since.
  stand.view = { ...stand.view, answer: { ...answer("current", "up-to-date"), at: Date.now() - 73 * 60 * 60 * 1000, old: true } };
  await page.reload();
  await expect(page.getByTestId("update-answer")).toHaveText(/^When it was last checked, 3 days ago, Wavesmith was up to date\./);
  await expect(page.getByTestId("update-offer")).toHaveCount(0);
});

test("says when it could not ask, with git's own words behind a closed line", async ({ page }) => {
  const stand = await settingsWith(page);
  stand.found = answer("no-answer", "no-answer", "Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection, then try again.\ngit said: fatal: unable to access");
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-answer")).toContainText("Wavesmith could not ask whether there is a newer version.");
  await expect(page.getByTestId("update-answer")).toContainText("Check the internet connection");
  await nothingToType(page);
  await expect(page.getByText("git said:")).toBeHidden();
  await page.getByTestId("update-answer").getByText(COMMAND_SAID).click();
  await expect(page.getByText("git said:")).toBeVisible();
  await expect(page.getByTestId("update-check")).toBeEnabled();
});

test("says why a copy can't update itself, and the one thing to do", async ({ page }) => {
  const stand = await settingsWith(page, { place: null });
  await expect(page.getByTestId("update-asks")).toContainText("Asks the place this copy was installed from");
  stand.found = answer("cannot", "cannot-no-git", "This copy can't update itself. It has no .git folder, as when it was downloaded as a ZIP file. It still works as it is.\nFix: install Wavesmith again as in the README, into a new folder. Your songs are in the folder data/ and your settings in the file .env: move both there.");
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-answer")).toContainText("This copy can't update itself, because it was downloaded as a file");
  await expect(page.getByTestId("update-answer")).toContainText("install Wavesmith again, into a new folder, and move your songs and settings there.");
  await nothingToType(page);
  await expect(page.getByTestId("update-start")).toHaveCount(0);

  // What only Terminal can do is behind a closed line.
  stand.found = answer("cannot", "cannot-changed-files", "This copy can't update itself. Files in its folder were changed, and the newest version changes them too: app/page.tsx.\nFix: set them aside with: cd ~/Wavesmith && git stash -u, then: wavesmith update");
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-answer")).toContainText("files of Wavesmith were changed on this computer");
  await expect(card(page)).not.toContainText("app/page.tsx", { useInnerText: true });
  await nothingToType(page);
  await page.getByTestId("update-answer").getByText(COMMAND_SAID).click();
  await expect(page.getByTestId("update-answer").getByText("git stash -u")).toBeVisible();
});

test("every answer, refusal and end of an update has a reason in plain view, and nothing to type", async ({ page }) => {
  // What the command says when it can't prove a process, and for a copy that was started by hand.
  const unproven = "Wavesmith may still be running.\nProcess 4321 looks like it, but Wavesmith can't be sure that it is its own, so it was left alone.\nFix: if you know that it is Wavesmith, end it: kill 4321\nThen run: wavesmith start";
  const byHand = "A Wavesmith is running on port 3000, and there is no record of it, so it can't be ended from here.\nFix: if it runs in a Terminal window, press Control-C there. If not, end it with: kill 4321\nThen run: wavesmith update";
  const stand = await settingsWith(page);
  for (const name of [...UPDATE_NAMES, "from-next-year"]) {
    const message = `${unproven}\n${byHand}`;
    const status = name.startsWith("went-back") || name.startsWith("put-back") ? "went-back" : "failed";
    stand.view = { ...FRESH, ...ended(status, name, message, { failed: name.startsWith("went-back") ? "build" : null }) };
    await page.evaluate(() => localStorage.removeItem("wavesmith.updateSeen"));
    await page.reload();
    const box = page.getByTestId("update-outcome");
    await expect(box, name).toBeVisible();
    expect((await box.locator("p").first().innerText()).length, name).toBeGreaterThan(15);
    await nothingToType(page);
    expect(await card(page).innerText(), name).not.toContain("4321");
    await box.getByText(COMMAND_SAID).click();
    await expect(box.getByText("kill 4321").first(), name).toBeVisible();
  }
  // And as answers to the question.
  for (const name of [...UPDATE_NAMES.filter((one) => /^(cannot|no-answer)/.test(one)), "from-next-year" as const]) {
    stand.view = { ...FRESH, answer: answer(name.startsWith("no-answer") ? "no-answer" : "cannot", name, byHand) };
    await page.reload();
    await expect(page.getByTestId("update-answer"), name).toContainText(/can't update itself|newer version/);
    await nothingToType(page);
  }
});

test("a refused update is shown once, with its reason and the next step", async ({ page }) => {
  const stand = await settingsWith(page, { answer: newer() });
  const refuse = async (name: string, message: string, words: string) => {
    stand.refusal = { name, message };
    await page.getByTestId("update-start").click();
    await page.getByTestId("update-yes").click();
    await expect(page.getByTestId("update-error")).toContainText(words);
    // The page has asked again since, and has the command's own note of it.
    await page.waitForResponse(/\/api\/update$/);
    await expect(page.getByTestId("update-outcome")).toHaveCount(0);
    expect((await card(page).innerText()).split(words)).toHaveLength(2);
    await nothingToType(page);
  };
  await refuse("no-answer", "Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection, then try again.", "Check the internet connection, then try again.");
  await refuse("unproven", "Wavesmith may still be running.\nFix: if you know that it is Wavesmith, end it: kill 4321", "it is not certain that it is this one");
  // It stays the only one after the page is loaded again.
  await page.reload();
  await expect(page.getByTestId("update-start")).toBeEnabled();
  await expect(page.getByTestId("update-outcome")).toHaveCount(0);
});

test("what is typed on Settings stays when nothing was updated: the page loads again only when the build changed", async ({ page }) => {
  const stand = await settingsWith(page);
  const { build } = (await (await page.request.get("/api/health")).json()) as { build: string };
  let loads = 0;
  page.on("load", () => (loads += 1));
  await page.evaluate(() => Object.assign(window, { typed: "not saved" }));
  // `wavesmith update` in Terminal, with nothing newer.
  stand.view = { ...stand.view, build, ...ended("updated", "up-to-date", "Wavesmith is up to date.") };
  await expect(page.getByTestId("update-outcome")).toContainText("Wavesmith is up to date.", { timeout: 20_000 });
  await page.waitForTimeout(2000);
  expect([loads, await page.evaluate(() => (window as unknown as { typed?: string }).typed)]).toEqual([0, "not saved"]);
  const loaded = page.waitForEvent("load");
  stand.view = { ...stand.view, build: "another-build" };
  await loaded;
});

test("while the update is under way the page waits, also after a reload, and then shows the new version once", async ({ page }) => {
  const stand = await settingsWith(page, { answer: newer() });
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  const progress = page.getByTestId("update-progress");
  await expect(progress).toContainText("Getting ready.");
  stand.view.running!.step = "build";
  await expect(progress).toContainText("Building the new version.");
  await page.reload();
  await expect(progress).toContainText("Building the new version.");

  // Wavesmith is stopped. No line tells the person to start it.
  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  await page.route("**/api/health", (route) => (stand.away ? route.abort("connectionrefused") : route.fulfill({ json: health })));
  stand.away = true;
  await expect(progress).toContainText("Wavesmith is stopped while the new version is put in place.");
  await nothingToType(page);
  await expect(page.getByTestId("away-for-update")).toContainText("comes back by itself", { timeout: 30_000 });
  await expect(page.getByText("Couldn't reach Wavesmith.")).toHaveCount(0);

  // It is back. The page loads itself again, because it belongs to the version from before.
  const loaded = page.waitForEvent("load");
  stand.view = { ...stand.view, ...NEW_BUILD, ...ended("updated", "updated-running", "Wavesmith is updated, and it is running again."), answer: null, version: { ...FRESH.version, date: "2026-12-20" } };
  stand.away = false;
  await loaded;
  await expect(page.getByTestId("update-outcome")).toContainText("Wavesmith is updated, and it is running again.");
  await expect(progress).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("update-check")).toBeVisible();
  await expect(page.getByTestId("update-outcome")).toHaveCount(0);
});

test("says that the update did not work and is as it was, and offers it again", async ({ page }) => {
  const stand = await settingsWith(page, { answer: newer() });
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  await expect(page.getByTestId("update-progress")).toBeVisible();
  stand.view = {
    ...stand.view,
    ...ended("went-back", "went-back-running", "The update did not work. The new version could not be built. Wavesmith is as it was before, and it is running again.\nWhat went wrong is in the log: wavesmith logs", { failed: "build", log: ["Module not found: ./not-there"] }),
  };
  await expect(page.getByTestId("update-outcome")).toContainText("The update did not work.");
  await expect(page.getByTestId("update-outcome")).toContainText("The new version could not be built. Wavesmith is as it was before, and it is running again.");
  await expect(page.getByTestId("update-outcome")).toContainText("You can try the update again.");
  await nothingToType(page);
  await expect(page.getByTestId("update-log")).toBeHidden();
  await page.getByTestId("update-outcome").getByText(COMMAND_SAID).click();
  await expect(page.getByTestId("update-log")).toHaveText("Module not found: ./not-there");
  await expect(page.getByTestId("update-start")).toBeEnabled();

  // One that is refused leaves everything as it is, and says why.
  stand.refusal = { name: "already-updating", message: "" };
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  await expect(page.getByTestId("update-error")).toHaveText("Wavesmith is being updated already.It ends by itself.");
  await expect(page.getByTestId("update-start")).toBeEnabled();
  await expect(page.getByTestId("update-outcome")).toBeVisible();
  // A newer answer says more than the update from before.
  stand.found = newer();
  await page.getByTestId("update-check").click();
  await expect(page.getByTestId("update-outcome")).toHaveCount(0);
  await expect(page.getByTestId("update-offer")).toBeVisible();
});

test("an update that takes much longer than usual says what brings Wavesmith back", async ({ page }) => {
  const stand = await settingsWith(page, { answer: newer() });
  await page.clock.install();
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  await expect(page.getByTestId("update-progress")).toBeVisible();
  stand.away = true;
  await page.clock.runFor(10_000);
  await expect(page.getByTestId("update-progress")).toContainText("Wavesmith is stopped");
  await expect(page.getByTestId("update-long")).toHaveCount(0);
  await page.clock.fastForward("21:00");
  await expect(page.getByTestId("update-long")).toContainText("This takes longer than usual.");
  await nothingToType(page);
  await expect(page.getByTestId("update-long")).toContainText("choose Start in Wavesmith's menu bar app. That finishes the update, or puts the version from before back.");
  await page.getByText("Details: what to type").click();
  await expect(page.getByTestId("update-long").getByText("wavesmith start")).toBeVisible();
});

test("an update that was started somewhere else ends on the page as well: once, and with the new version's page", async ({ page }) => {
  const stand = await settingsWith(page, { answer: newer() });
  // As the menu bar or Terminal does it: the update holds its lock, and its note comes a moment later.
  const startedAt = new Date().toISOString();
  stand.view = { ...stand.view, running: { startedAt: null, step: null } };
  await expect(page.getByTestId("update-progress")).toBeVisible({ timeout: 20_000 });
  stand.view = { ...stand.view, running: { startedAt, step: "build" } };
  await expect(page.getByTestId("update-progress")).toContainText("Building the new version.");
  stand.away = true;
  await expect(page.getByTestId("update-progress")).toContainText("Wavesmith is stopped");
  const loaded = page.waitForEvent("load");
  const done = "Wavesmith is updated, and it is running again.";
  stand.view = { ...stand.view, running: null, answer: null, ...ended("updated", "updated-running", done, { startedAt }), ...NEW_BUILD };
  stand.away = false;
  await loaded;
  await expect(page.getByTestId("update-outcome")).toContainText(done);
  await expect(page.getByTestId("update-error")).toHaveCount(0);
  // Not one more time, and nothing in red later either.
  let more = 0;
  page.on("load", () => (more += 1));
  await page.waitForTimeout(3000);
  expect(more).toBe(0);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("update-outcome")).toHaveCount(0);
});

test("a page that never saw the update is loaded again for it", async ({ page }) => {
  const stand = await settingsWith(page);
  const loaded = page.waitForEvent("load");
  stand.view = { ...stand.view, ...NEW_BUILD, ...ended("updated", "updated-running", "Wavesmith is updated, and it is running again.") };
  await loaded;
  await expect(page.getByTestId("update-outcome")).toContainText("Wavesmith is updated");
});

test("shows the outcome in the tab that was clicked, also when another tab showed it first", async ({ page, context }) => {
  const stand = await settingsWith(page, { answer: newer() });
  const other = await context.newPage();
  await other.route(/\/api\/update$/, (route) => (stand.away ? route.abort("connectionrefused") : route.fulfill({ json: stand.view })));
  await other.goto("/settings");
  await expect(other.getByTestId("update-check")).toBeVisible();
  await page.getByTestId("update-start").click();
  await page.getByTestId("update-yes").click();
  await expect(other.getByTestId("update-progress")).toBeVisible();
  await expect(page.getByTestId("update-progress")).toBeVisible();
  // The tab that was clicked hears of it last.
  let late = true;
  await page.route(/\/api\/update$/, (route) => (late ? route.abort("connectionrefused") : route.fulfill({ json: stand.view })));
  stand.view = { ...stand.view, ...NEW_BUILD, ...ended("updated", "updated-running", "Wavesmith is updated, and it is running again."), answer: null };
  await expect(other.getByTestId("update-outcome")).toContainText("Wavesmith is updated");
  late = false;
  await expect(page.getByTestId("update-outcome")).toContainText("Wavesmith is updated");
  await page.reload();
  await expect(page.getByTestId("update-check")).toBeVisible();
  await expect(page.getByTestId("update-outcome")).toHaveCount(0);
});

test("the update is disabled while a song is being made, with the reason beside it", async ({ page }) => {
  const reason = "Wavesmith is making a song right now. When the song is done, you can update.";
  const stand = await settingsWith(page, { answer: newer(), blocked: "song" });
  await expect(page.getByTestId("update-start")).toBeDisabled();
  await expect(page.getByTestId("update-blocked")).toHaveText(reason);
  await expect(page.getByTestId("update-start")).toHaveAccessibleDescription(reason);
  // Asking is possible all the same. When the song is done, the page notices by itself.
  await expect(page.getByTestId("update-check")).toBeEnabled();
  stand.view = { ...stand.view, blocked: null };
  await expect(page.getByTestId("update-start")).toBeEnabled({ timeout: 20_000 });

  // A setup that can't be judged: the installer is the way on, and the Guide shows how.
  stand.view = { ...stand.view, blocked: "setup-unsure" };
  await expect(page.getByTestId("update-blocked")).toContainText("If it is no longer running, run the installer again.", { timeout: 20_000 });
  await nothingToType(page);
  await expect(page.getByTestId("update-blocked").getByRole("link")).toHaveAttribute("href", "/guide#installer");
});

test("an update that did not finish can be finished, without asking first", async ({ page }) => {
  const stand = await settingsWith(page, { unfinished: "unfinished-update" });
  await expect(page.getByTestId("update-offer")).toContainText("The last update did not finish.");
  await page.getByRole("button", { name: "Finish the update" }).click();
  await page.getByTestId("update-yes").click();
  await expect(page.getByTestId("update-progress")).toBeVisible();
  expect([stand.asked, stand.started]).toEqual([0, 1]);
});

test("asks only after the switch is turned on, or after a click", async ({ page }) => {
  const stand = await settingsWith(page);
  const saved: unknown[] = [];
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const body = route.request().postDataJSON() as { dailyUpdateCheck: boolean };
    saved.push(body);
    // The app asks by itself from now on, and has found one.
    stand.view = { ...stand.view, daily: { on: body.dailyUpdateCheck, blocked: null }, answer: body.dailyUpdateCheck ? newer() : null };
    return route.fulfill({ json: { ok: true } });
  });
  const daily = page.getByRole("switch", { name: "Check for a newer version once a day" });
  await expect(daily).not.toBeChecked();
  await expect(daily).toHaveAccessibleDescription(/asks github\.com by itself, at most once in 24 hours/);
  await page.goto("/");
  await page.goto("/settings");
  await expect(daily).toBeVisible();
  expect([stand.asked, saved.length]).toEqual([0, 0]);
  await daily.click();
  await expect(daily).toBeChecked();
  await expect(page.getByTestId("update-offer")).toBeVisible();
  // The page itself asked for nothing but the switch.
  expect([stand.asked, stand.started, saved]).toEqual([0, 0, [{ dailyUpdateCheck: true }]]);
  await daily.click();
  await expect(daily).not.toBeChecked();
});

test("a newer version puts a mark on Settings, in words too, and the link leads to the card", async ({ page }) => {
  await settingsWith(page, { answer: newer() });
  const link = page.getByRole("banner").getByRole("link", { name: /^Settings/ });
  await expect(link).toHaveAccessibleName("Settings");
  const health = (await (await page.request.get("/api/health")).json()) as Record<string, unknown>;
  let mark = "newer";
  await page.route("**/api/health", (route) => route.fulfill({ json: { ...health, update: { mark, running: false } } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("update-dot")).toBeVisible();
  await expect(link).toHaveAccessibleName(/a newer version is available/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await link.click();
  await expect(page.getByTestId("update-offer")).toBeInViewport();
  mark = "unfinished";
  await expect(link).toHaveAccessibleName(/the last update did not finish/);
});

test("the card can be read in every look, light and dark", async ({ page }) => {
  await settingsWith(page, { answer: newer(), blocked: "setup-unsure", ...ended("went-back", "went-back-parts-missing", "The update did not work.", { failed: "build", log: ["Module not found"] }) });
  for (const mode of ["light", "dark"]) {
    await page.evaluate((theme) => localStorage.setItem("theme", theme), mode);
    await page.reload();
    for (const look of ["wavesmith", "classic", "studio", "neon", "analog", "zine", "aurora", "mainstage"]) {
      await page.getByTestId(`look-${look}`).check();
      await expect(page.getByTestId("update-offer")).toBeVisible();
      const low = await card(page).evaluate((section) => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const over = (colors: string[]) => {
          canvas.clearRect(0, 0, 1, 1);
          for (const color of colors) {
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
          }
          return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const light = (rgb: number[]) => {
          const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const found: string[] = [];
        for (const el of section.querySelectorAll<HTMLElement>("p, h2, a, label, summary, button, code")) {
          const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
          if (!words || !el.checkVisibility() || el.matches(":disabled")) continue;
          const behind: string[] = [];
          for (let at: HTMLElement | null = el; at; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
          const [a, b] = [light(over(behind)), light(over([...behind, getComputedStyle(el).color]))];
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) found.push(`${el.textContent!.slice(0, 30)}: ${ratio.toFixed(2)}`);
        }
        return found;
      });
      expect(low, `${look}, ${mode}`).toEqual([]);
    }
  }
});
