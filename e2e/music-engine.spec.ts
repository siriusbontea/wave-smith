/**
 * e2e/music-engine.spec.ts — Settings → Engine → Music engine. The server runs
 * in demo mode, which always wins, so no company is contacted whatever is
 * selected. The pages a person sees with a hosted engine in use are shown by
 * changing the health answer in the browser.
 */
import { expect, type Page, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clearFinishedJobs, dismissTourIfPresent } from "./helpers";

const KEY = "hosted-e2e-do-not-leak-T5n8";
const HEADERS = {
  "Content-Type": "application/json",
  "x-wavesmith-request": "1",
  Origin: "http://127.0.0.1:3100",
};
const patch = (page: Page, data: unknown) => page.request.patch("/api/settings", { data, headers: HEADERS });

async function choose(page: Page, option: string) {
  await page.getByTestId("music-engine").click();
  await page.getByRole("option", { name: option }).click();
}

/** The answers a server outside demo mode gives when ElevenLabs Music is selected. */
async function pretendHosted(page: Page, problem: string | null) {
  await page.route("**/api/health", async (route) => {
    const body = (await (await route.fetch()).json()) as Record<string, unknown>;
    await route.fulfill({
      json: {
        ...body,
        mockEngine: false,
        engine: { state: problem ? "offline" : "ready", modelsInitialized: !problem, llmInitialized: false, loadedModel: "music_v2_5", loadedLmModel: null },
        musicEngine: { id: "elevenlabs", name: "ElevenLabs Music", company: "ElevenLabs", problem },
        extend: { model: "acestep-v15-base", ready: false, hint: "" },
      },
    });
  });
}

test.beforeEach(async ({ page }) => {
  await dismissTourIfPresent(page);
});

// The suite shares one server. Leave it on this computer, with no keys.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const body of [
    { musicEngine: "local", clearElevenLabsApiKey: true },
    { serviceSetup: { service: "gemini", clearApiKey: true } },
  ]) {
    expect((await patch(page, body)).ok()).toBe(true);
  }
});

test("a hosted engine is a choice, says what it is, and never shows the key again", async ({ page }) => {
  await page.goto("/settings");
  const panel = page.getByTestId("music-engine-settings");
  await expect(page.getByTestId("music-engine")).toContainText("This computer");
  await expect(page.getByTestId("music-engine-experimental")).toHaveCount(0);

  for (const [name, company] of [["Google Lyria", "Google"], ["ElevenLabs Music", "ElevenLabs"]] as const) {
    await choose(page, name);
    await expect(page.getByTestId("music-engine-experimental")).toHaveText(
      "Experimental — written from the published API documents and not yet run against a live account.",
    );
    await expect(page.getByTestId("music-engine-sends")).toContainText(`your description and lyrics are sent to ${company}`);
    await expect(page.getByTestId("music-engine-rules")).toContainText(`${company} applies its own content rules`);
    await expect(panel.getByRole("link", { name: `Read ${company}'s rules` })).toHaveAttribute("href", /^https:\/\//);
    await expect(panel).not.toContainText("$");
  }

  await page.getByLabel("ElevenLabs API key").fill(KEY);
  await page.getByTestId("music-key-save").click();
  await expect(page.getByTestId("music-key-note")).toContainText("ends in T5n8");
  await expect(page.getByLabel("ElevenLabs API key")).toHaveValue("");
  await page.reload();
  await expect(page.getByTestId("music-key-note")).toContainText("ends in T5n8");
  expect(await page.content()).not.toContain(KEY);
  for (const url of ["/api/settings", "/api/health", "/api/library/export"]) {
    expect(await (await page.request.get(url)).text()).not.toContain(KEY);
  }

  // Back to this computer: the key is not forgotten on disk.
  await choose(page, "This computer");
  const unused = page.getByTestId("unused-keys");
  await expect(unused).toContainText("ElevenLabs (ends in T5n8)");
  await unused.getByRole("button", { name: "Remove saved ElevenLabs key" }).click();
  await expect(unused).toHaveCount(0);
});

test("the Gemini key that Google Lyria uses is not called unused", async ({ page }) => {
  expect((await patch(page, { serviceSetup: { service: "gemini", apiKey: KEY } })).ok()).toBe(true);
  await page.goto("/settings");
  await expect(page.getByTestId("unused-keys")).toContainText("Google Gemini");
  await choose(page, "Google Lyria");
  await expect(page.getByTestId("music-key-note")).toContainText("ends in T5n8");
  await expect(page.getByTestId("unused-keys")).toHaveCount(0);
});

test("with a hosted engine the app says who makes the song, and edits are off", async ({ page }) => {
  await page.goto("/");
  await clearFinishedJobs(page);
  await page.getByTestId("prompt-input").fill("hosted wording check");
  await page.getByTestId("forge").click();
  await expect(page.getByTestId("job-succeeded")).toBeVisible({ timeout: 20_000 });

  await pretendHosted(page, null);
  await page.reload();
  await expect(page.locator("#prompt-hint")).toContainText("sent to ElevenLabs, once for each variation");
  await expect(page.getByTestId("hosted-note")).toContainText("ElevenLabs applies its own rules");
  await expect(page.getByTestId("forge-cost")).toContainText("Forge sends 2 requests to ElevenLabs");
  await expect(page.getByTestId("forge-cost")).toContainText("variation. ElevenLabs charges the key owner's account");
  await expect(page.getByTestId("enhance")).toBeDisabled();
  await expect(page.locator("body")).not.toContainText(/on this computer\.? *$|made on this computer|forged on this computer/);
  await expect(page.getByText("The music engine is not running")).toHaveCount(0);

  await page.goto("/library");
  await page.getByTestId("song-item").first().click();
  await expect(page.getByTestId("hosted-edit-note")).toContainText('set Music engine back to "This computer"');
  await expect(page.getByTestId("regenerate-section-0")).toBeDisabled();
  await expect(page.getByTestId("extend-song")).toBeDisabled();
  await expect(page.getByText("needs an extra download")).toHaveCount(0);
  await expect(page.getByTestId("generate-stems")).toBeEnabled();
  await expect(page.getByTestId("generate-midi")).toBeEnabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await pretendHosted(page, "ElevenLabs Music is selected, but there is no ElevenLabs API key.");
  await page.goto("/");
  await expect(page.getByText("New songs cannot be made yet.")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const { songs } = (await (await page.request.get("/api/songs")).json()) as { songs: { id: string; title: string }[] };
  for (const song of songs.filter(({ title }) => title.startsWith("Hosted wording check"))) {
    expect((await page.request.delete(`/api/songs/${song.id}`, { headers: HEADERS })).ok()).toBe(true);
  }
});

test("setup that failed or is running never hides the Music engine choice", async ({ page }) => {
  const dataDir = fs.readFileSync(path.join(os.tmpdir(), "wavesmith-e2e-datadir"), "utf8").trim();
  const file = path.join(dataDir, "setup-progress.json");
  const engine = page.getByTestId("music-engine");
  try {
    for (const progress of [
      { running: false, phase: "failed", message: "Setup stopped before it finished." },
      { running: false, phase: "stopped", message: "Setup stopped before it finished." },
      { running: true, phase: "models", percent: 40, message: "Downloading" },
    ]) {
      fs.writeFileSync(file, JSON.stringify(progress));
      await page.goto("/");
      await expect(page.getByTestId("setup-screen")).toBeVisible();
      await page.getByRole("link", { name: "Choose a music engine in Settings" }).click();
      await expect(engine).toContainText("This computer");
      await expect(page.getByText(progress.running ? "Setup is still running." : "Setup did not finish.")).toBeVisible();

      // There, back, and there again, with a reload after each.
      for (const name of ["ElevenLabs Music", "This computer", "Google Lyria", "This computer"]) {
        await choose(page, name);
        await expect(engine).toContainText(name);
        await expect
          .poll(async () => {
            const body = (await (await page.request.get("/api/settings")).json()) as { musicEngine: { selected: string } };
            return body.musicEngine.selected;
          })
          .toBe({ "ElevenLabs Music": "elevenlabs", "Google Lyria": "lyria" }[name] ?? "local");
        await page.reload();
        await expect(engine).toContainText(name);
        await expect(page.getByTestId("setup-screen")).toHaveCount(0);
      }
    }

    // With a hosted engine in use, Create is open, but Forge waits for a setup that is running.
    await pretendHosted(page, null);
    await page.goto("/");
    await page.getByTestId("prompt-input").fill("not yet");
    await expect(page.getByTestId("forge-waits")).toContainText("Forge after setup has finished.");
    await expect(page.getByTestId("forge")).toBeDisabled();
    await expect(page.getByTestId("forge-cost")).toHaveCount(0);

    fs.writeFileSync(file, JSON.stringify({ running: false, phase: "failed", message: "Setup stopped before it finished." }));
    await expect(page.getByTestId("forge")).toBeEnabled();
    await expect(page.getByTestId("forge-waits")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("prompt-input")).toBeVisible();
    await expect(page.getByTestId("setup-screen")).toHaveCount(0);

    // A paired phone cannot change the engine, so its setup screen does not say to.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.route("**/api/settings", async (route) => {
      const body = (await (await route.fetch()).json()) as Record<string, unknown>;
      await route.fulfill({ json: { ...body, client: "phone" } });
    });
    const told = page.waitForResponse("**/api/settings");
    await page.goto("/");
    await told;
    await expect(page.getByTestId("setup-screen")).toBeVisible();
    await expect(page.getByTestId("setup-hosted")).toHaveCount(0);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test("a hosted forge can be stopped, and a short result reads as a warning", async ({ page }) => {
  const job = {
    id: "e2e-hosted-job",
    type: "generate",
    label: "Song",
    editKind: null,
    status: "running",
    progress: 0.33,
    stage: "Waiting for ElevenLabs Music: take 2 of 3...",
    error: null,
    canStop: true,
    songId: null,
    midiSource: null,
    result: null as unknown,
    createdAt: Date.now(),
    startedAt: Date.now(),
    finishedAt: null,
  };
  const stops: string[] = [];
  await page.route("**/api/jobs", (route) => route.fulfill({ json: { jobs: [job] } }));
  await page.route("**/api/jobs/*/stop", async (route) => {
    stops.push(route.request().url());
    const message = "1 of 3 songs was made and saved. This forge was stopped.";
    Object.assign(job, {
      status: "succeeded",
      canStop: false,
      result: { songIds: ["a"], variationGroupId: "g", requested: 3, message },
    });
    await route.fulfill({ status: 202, json: { stopping: job.id } });
  });
  await page.goto("/");
  await page.getByTestId("job-stop").click();
  await expect(page.getByTestId("job-partial")).toContainText("1 of 3 songs was made and saved.");
  await expect(page.getByText("Only some songs were made")).toBeVisible();
  await expect(page.getByTestId("queue-strip")).not.toContainText("Done");
  await expect(page.getByTestId("job-stop")).toHaveCount(0);
  expect(stops).toHaveLength(1);
});

test("a paired phone is told who makes the song and who pays", async ({ page }) => {
  await page.route("**/api/phone", (route) => route.fulfill({ json: { via: "phone" } }));
  await page.route("**/api/settings", async (route) => {
    const body = (await (await route.fetch()).json()) as Record<string, unknown>;
    const musicEngine = { id: "elevenlabs", name: "ElevenLabs Music", company: "ElevenLabs", problem: null };
    await route.fulfill({ json: { ...body, client: "phone", mockEngine: false, musicEngine } });
  });
  await page.goto("/settings");
  await expect(page.getByTestId("phone-access")).toContainText("Songs are saved on the computer.");
  await expect(page.getByTestId("music-engine-phone")).toContainText(
    "ElevenLabs charges the owner's account for each variation.",
  );
});
