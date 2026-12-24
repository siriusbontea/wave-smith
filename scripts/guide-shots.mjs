#!/usr/bin/env node
/**
 * scripts/guide-shots.mjs — take every screenshot the Guide uses.
 *
 *   pnpm guide:shots                         demo mode (built-in sample audio)
 *   GUIDE_BASE_URL=http://127.0.0.1:3000 \
 *     pnpm guide:shots                       against a running Wavesmith
 *
 * Demo mode starts its own copy of the app on a spare port with an empty
 * library in a temporary folder, so it never touches your songs. Run
 * `pnpm build` first.
 *
 * With GUIDE_BASE_URL the script drives the app you point it at: it MAKES NEW
 * SONGS there (real ones, if the engine is running) and marks setup as seen.
 * Point it at a scratch copy (DATA_DIR=/some/empty/folder), not your library.
 * Real songs take minutes each; GUIDE_EXTRA_SONGS=0 skips the four extra ones
 * that fill out the Library picture.
 *
 * Pictures go to public/guide/*.png, and their sizes to
 * public/guide/manifest.json, which the Guide page reads. Re-run whenever the
 * look changes. GUIDE_THEME=light shoots the light theme instead of dark.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "guide");
const PORT = 3190;
const external = process.env.GUIDE_BASE_URL;
const BASE = external ?? `http://127.0.0.1:${PORT}`;
const THEME = process.env.GUIDE_THEME === "light" ? "light" : "dark";
/** Real songs take a while; demo ones are instant. */
const SONG_TIMEOUT_MS = external ? 20 * 60_000 : 30_000;
const SLOW_TIMEOUT_MS = external ? 15 * 60_000 : 30_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForApp() {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`Wavesmith did not answer at ${BASE}`);
}

let server = null;
let dataDir = null;
if (!external) {
  if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) {
    console.error("No build found — run `pnpm build` first.");
    process.exit(1);
  }
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-guide-"));
  server = spawn("pnpm", ["start", "--hostname", "127.0.0.1", "--port", String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, MOCK_ENGINE: "1", DATA_DIR: dataDir },
    stdio: "ignore",
    detached: true, // own process group, so the whole tree can be stopped
  });
}

function stopServer() {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
}
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));

const manifest = {};
/** PNG width/height live at fixed offsets in the header. */
function pngSize(file) {
  const buf = fs.readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function shoot(target, name) {
  const file = path.join(OUT, `${name}.png`);
  await target.screenshot({ path: file, animations: "disabled" });
  manifest[name] = pngSize(file);
  console.log(`  ${name}.png  ${manifest[name].width}×${manifest[name].height}`);
}

async function api(method, route, body) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${await res.text()}`);
  return res.json();
}

async function waitForJobs(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { jobs } = await api("GET", "/api/jobs");
    if (!jobs.some((j) => j.status === "queued" || j.status === "running")) return jobs;
    if (Date.now() > deadline) throw new Error("Songs did not finish in time");
    await sleep(1000);
  }
}

await waitForApp();
fs.mkdirSync(OUT, { recursive: true });
console.log(`Shooting the Guide from ${BASE} (${THEME} theme${external ? "" : ", demo mode"})`);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1120, height: 800 },
  deviceScaleFactor: 2,
  colorScheme: THEME,
  reducedMotion: "reduce",
});
const page = await context.newPage();
// next-themes reads this before first paint.
await context.addInitScript((theme) => localStorage.setItem("theme", theme), THEME);

try {
  // ── 1. Welcome + setup ────────────────────────────────────────────────────
  await api("PATCH", "/api/settings", { onboardingComplete: false });
  await page.goto(BASE);
  await page.getByTestId("onboarding-tour").waitFor();
  await shoot(page, "welcome");

  await page.getByTestId("tour-setup").click();
  await page.getByTestId("system-summary").waitFor();
  await shoot(page.locator("main"), "setup-computer");
  await page.getByTestId("setup-next").click();
  await page.getByRole("heading", { name: "Music engine" }).waitFor();
  await shoot(page.locator("main"), "setup-engine");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("writer-recommendation").waitFor();
  await sleep(1500); // let the writer status settle
  await shoot(page.locator("main"), "setup-writer");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-finish").click();
  await page.getByTestId("prompt-input").waitFor();

  // ── 2. Create ─────────────────────────────────────────────────────────────
  await page.getByTestId("prompt-input").fill(
    "dreamy synthwave for a night drive, warm analog synths, steady beat, soft female vocals",
  );
  await shoot(page.locator("main"), "create");

  await page.getByTestId("advanced-tab").click();
  const writeLyrics = page.getByTestId("generate-lyrics");
  if (await writeLyrics.isVisible().catch(() => false)) {
    await writeLyrics.click();
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="lyrics-input"]')?.value ?? "").length > 40,
      null,
      { timeout: SLOW_TIMEOUT_MS },
    );
  }
  await page.locator("#style-tags").fill("retro, wide, nostalgic");
  await page.locator("#bpm").fill("96");
  await shoot(page.locator("main"), "create-advanced");

  await page.getByTestId("forge").click();
  await page.getByTestId("job-succeeded").first().waitFor({ timeout: SONG_TIMEOUT_MS });
  await page.getByTestId("queue-strip").scrollIntoViewIfNeeded();
  await shoot(page, "create-done");

  // A fuller Library: two more ideas, made through the same queue. Skipped
  // with GUIDE_EXTRA_SONGS=0 when the app you point at already has songs.
  for (const prompt of process.env.GUIDE_EXTRA_SONGS === "0" ? [] : [
    "warm acoustic folk ballad, fingerpicked guitar, gentle male voice, intimate",
    "epic orchestral trailer, soaring strings, thunderous drums, brass swells",
  ]) {
    await api("POST", "/api/generate", { prompt, variations: 2, durationS: 60 });
  }
  await waitForJobs(SONG_TIMEOUT_MS * 2);

  // ── 3. Library ────────────────────────────────────────────────────────────
  await page.goto(`${BASE}/library`);
  await page.getByTestId("song-item").first().waitFor();
  await sleep(800); // covers paint
  await shoot(page.locator("main"), "library");

  // ── 4. Song page, stems, MIDI ─────────────────────────────────────────────
  await page.getByTestId("song-item").first().click();
  await page.getByTestId("song-view").waitFor();
  await page.getByTestId("waveform").waitFor();
  // The waveform draws once the audio is decoded — seconds for a real,
  // full-length song — so wait for ink on the canvas, not for a fixed time.
  await page.waitForFunction(
    () => {
      const host = document.querySelector('[data-testid="waveform"]');
      const roots = [host, ...[...host.querySelectorAll("*")].map((e) => e.shadowRoot).filter(Boolean)];
      return roots
        .flatMap((r) => [...r.querySelectorAll("canvas")])
        .some((c) => {
          if (!c.width || !c.height) return false;
          const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
          for (let i = 3; i < data.length; i += 4 * 97) if (data[i] > 0) return true;
          return false;
        });
    },
    null,
    { timeout: SLOW_TIMEOUT_MS, polling: 500 },
  );
  await sleep(300);
  await shoot(page, "song");

  await page.getByTestId("generate-stems").click();
  await page.getByTestId("download-stems-zip").waitFor({ timeout: SLOW_TIMEOUT_MS });
  await shoot(page.getByTestId("stems-section"), "song-stems");

  await page.getByTestId("generate-midi").click();
  await page.getByTestId("download-midi-master").waitFor({ timeout: SLOW_TIMEOUT_MS });
  await shoot(page.getByTestId("midi-section"), "song-midi");

  // ── 5. Settings ───────────────────────────────────────────────────────────
  await page.goto(`${BASE}/settings`);
  await page.getByTestId("settings-page").waitFor();
  await page.getByTestId("writer-local").waitFor();
  await sleep(1500);
  await shoot(page.locator("#music-engine"), "settings-engine");
  await shoot(page.locator("#lyric-writer"), "settings-writer");

  fs.writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Done — ${Object.keys(manifest).length} pictures in public/guide/`);
} finally {
  await browser.close();
  stopServer();
}
