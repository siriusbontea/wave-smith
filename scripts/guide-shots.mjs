#!/usr/bin/env node
/**
 * scripts/guide-shots.mjs — takes every picture in the Guide (app/guide).
 *
 *   wavesmith stop               if Wavesmith runs from this folder
 *   MOCK_ENGINE=1 pnpm build     once, and again after a screen has changed
 *   pnpm guide:shots
 *   pnpm build                   before you use this folder with the real engine
 *
 * Starts its own copy of the built app in demo mode on 127.0.0.1:3190, with a
 * new library in a temporary folder (TMPDIR), and removes both at the end. It
 * never touches your songs, needs no engine and no network, and can be run
 * again at any time. The pictures in public/guide are replaced only after all
 * of them were taken. PLAYWRIGHT_BROWSERS_PATH is respected.
 *
 * The build has to be a demo one because the line under the title on Create is
 * fixed when the app is built. It replaces the build a running Wavesmith is
 * using, so stop that first, and build normally afterwards.
 *
 * What is made up here, so that nothing about this computer is in a picture:
 * the songs (put in through the app's own library import), the setup progress,
 * a stopped engine, the computer in Settings, and the phone's address and code.
 *
 * Pictures: dark, 2x, with their sizes in public/guide/manifest.json, which the
 * page reads. To add one: take it here, run this, then use its name in
 * app/guide/page.tsx.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import QRCode from "qrcode";
import { advisePlanning, describeInUse, downloadRefusal, engineTierFor, largerThanSuggested } from "../lib/setup/recommend.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "guide");
const PORT = 3190;
const BASE = `http://127.0.0.1:${PORT}`;
/** The width where the library has four columns and every page is one column. */
const WIDTH = 800;
/** The phone page is taken at this moment, so its countdown is always the same. */
const NOW = Date.UTC(2026, 11, 20, 18, 0);

// ── The app ─────────────────────────────────────────────────────────────────

if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) fail("There is no build. Run: MOCK_ENGINE=1 pnpm build");
if (!(await portIsFree())) fail(`Something is already using port ${PORT}. Stop it, then run this again.`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-guide-"));
const dataDir = path.join(work, "data");
const shots = path.join(work, "shots");
fs.mkdirSync(dataDir);
fs.mkdirSync(shots);

const server = spawn(
  process.execPath,
  [path.join(ROOT, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(PORT)],
  {
    cwd: ROOT,
    // Not this shell's variables: one of them could be a key. HOME is empty, so no sign-in is found either.
    env: { ...blankEnvFiles(), PATH: process.env.PATH, HOME: work, TZ: "UTC", MOCK_ENGINE: "1", DATA_DIR: dataDir },
    stdio: ["ignore", "ignore", "inherit"],
  },
);
const serverGone = new Promise((resolve) => server.once("exit", resolve));
process.on("exit", () => {
  server.kill("SIGKILL");
  fs.rmSync(work, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function portIsFree() {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(PORT, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

/** Next reads .env files itself, but not for a name that is already set. An empty value means "not set" to the app. */
function blankEnvFiles() {
  const names = [".env", ".env.local", ".env.production", ".env.production.local"].flatMap((file) => {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) return [];
    return [...fs.readFileSync(full, "utf8").matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((m) => m[1]);
  });
  return Object.fromEntries(names.map((name) => [name, ""]));
}

async function waitForApp() {
  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) throw new Error("The app stopped while starting.");
    const health = await fetch(`${BASE}/api/health`).then((r) => r.json(), () => null);
    if (health?.mockEngine === true && health.db === "ok") return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("The app did not answer in demo mode.");
}

async function send(method, route, body) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { "Content-Type": "application/json", "x-wavesmith-request": "1", Origin: BASE },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return res.json();
}

// ── Songs ───────────────────────────────────────────────────────────────────

/** The same song as in the README's pictures. */
const PROMPT = "bright english synth pop, 80s chorus guitars, warm vocals, radio-ready, nostalgic but hopeful";
const LYRICS = `[verse]
City lights are humming through the window glass
I keep your message open, let the minutes pass

[chorus]
Neon afterglow, don't let the night get old
Hold the melody until the morning shows`;

const LIBRARY = [
  { title: "Neon Afterglow", takes: 2, day: 20, tags: ["synth pop", "80s", "vocals"], prompt: PROMPT, lyrics: LYRICS, favorite: true },
  { title: "Paper Lanterns", takes: 1, day: 19, tags: ["city pop", "japanese"], prompt: "japanese city pop, slap bass, summer evening" },
  { title: "Slow Tide", takes: 1, day: 18, tags: ["lo-fi", "instrumental"], prompt: "lo-fi beat, soft piano, rain" },
  { title: "Arcade Heart", takes: 4, day: 17, tags: ["hyperpop", "synth"], prompt: "hyperpop, glitchy synths, pitched vocals" },
];

async function fillLibrary() {
  const songs = LIBRARY.flatMap(({ title, takes, day, tags, prompt, lyrics = null, favorite = false }) => {
    const slug = title.toLowerCase().replace(" ", "-");
    return Array.from({ length: takes }, (_, i) => ({
      id: `${slug}-${i + 1}`,
      title: takes > 1 ? `${title} (take ${i + 1})` : title,
      prompt,
      lyrics,
      tags,
      bpm: 100,
      keyScale: "C major",
      timeSignature: "4",
      durationS: 10,
      model: "mock",
      variationGroupId: slug,
      audioPath: `${slug}-${i + 1}/take.mp3`,
      artSeed: `${slug}-${i + 1}`,
      favorite: favorite && i === 0,
      createdAt: Date.UTC(2026, 11, day, 12) - i,
    }));
  });
  for (const song of songs) {
    const file = path.join(dataDir, "audio", song.audioPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "public", "demo-clip.mp3"), file);
  }
  const { imported, missingAudio } = await send("POST", "/api/library/import", { songs });
  if (imported !== songs.length || missingAudio) throw new Error("The songs were not all imported.");
}

// ── Pictures ────────────────────────────────────────────────────────────────

const manifest = {};
/** Text that must not be in a picture: this computer's names and folders. */
const PRIVATE = [os.homedir(), work, os.tmpdir(), "/Users/", "/home/", os.hostname().split(".")[0]].filter((s) => s.length > 3);

/** Loads a page and waits until its lettering is there. */
async function open(page, route, ready) {
  await page.goto(BASE + route);
  // Messages in the corner come and go. They would sit on top of what is shown.
  await page.addStyleTag({ content: "[data-sonner-toaster] { display: none !important }" });
  await ready.first().waitFor();
}

/**
 * One picture around the given parts of the page. The window is first made as
 * tall as the page, so that nothing scrolls and the header and the player,
 * which stay in view, do not cover anything.
 */
async function shoot(page, name, parts, { pad = 12, tall = true, pointer = false } = {}) {
  // A button that was just pressed looks different while the pointer is on it.
  if (!pointer) await page.mouse.move(0, 0);
  if (tall) {
    const { width } = page.viewportSize();
    const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
    await page.setViewportSize({ width, height: Math.max(height, 400) });
  }
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const { width, height } = page.viewportSize();
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()));
  if (boxes.some((box) => !box)) throw new Error(`${name}: a part of the picture is not on the page.`);
  const left = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)) - pad));
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad));
  const right = Math.min(width, Math.ceil(Math.max(...boxes.map((b) => b.x + b.width)) + pad));
  const bottom = Math.min(height, Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + pad));
  const clip = { x: left, y: top, width: right - left, height: bottom - top };

  const words = await page.evaluate((c) => {
    const inside = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > c.x && r.left < c.x + c.width && r.bottom > c.y && r.top < c.y + c.height;
    };
    return [...document.body.querySelectorAll("*")]
      .filter(inside)
      .flatMap((el) => [el.value, ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data)])
      .filter((text) => typeof text === "string")
      .join("\n");
  }, clip);
  const found = PRIVATE.filter((text) => words.includes(text));
  if (found.length) throw new Error(`${name}: the picture would show a name or folder of this computer.`);

  const file = path.join(shots, `${name}.png`);
  await page.screenshot({ path: file, clip, animations: "disabled" });
  // A PNG has its width and height at fixed places near the start.
  const png = fs.readFileSync(file);
  manifest[name] = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  console.log(`  ${name}  ${manifest[name].width}x${manifest[name].height}  ${Math.round(png.length / 1024)} KB`);
}

/** wavesurfer draws once the audio is decoded. Wait for its pixels. */
function waveDrawn(page) {
  return page.waitForFunction(() => {
    const canvas = document.querySelector('[data-testid="waveform"] > div')?.shadowRoot?.querySelector("canvas");
    if (!canvas?.width) return false;
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) drawn += 1;
    return drawn > 500;
  });
}

/**
 * The page loads a part only when it is played, and until then the browser draws
 * its player in more than one way. Load them all, and wait for each length.
 */
async function playersReady(players, count) {
  await players.nth(count - 1).waitFor();
  await players.evaluateAll((all) =>
    Promise.all(
      all.map(
        (audio) =>
          new Promise((resolve, reject) => {
            audio.addEventListener("canplaythrough", resolve, { once: true });
            audio.addEventListener("error", () => reject(new Error("A part did not load.")), { once: true });
            audio.preload = "auto";
            audio.load();
          }),
      ),
    ),
  );
}

let browser;
try {
  await waitForApp();
  if (!(await (await fetch(BASE)).text()).includes("Demo mode plays a short sample clip")) {
    throw new Error("This build was not made for demo mode. Run: MOCK_ENGINE=1 pnpm build");
  }
  await fillLibrary();
  console.log("Taking the Guide's pictures in demo mode");
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: WIDTH, height: 700 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  });
  await context.addInitScript(() => localStorage.setItem("theme", "dark"));
  // Everything comes from this copy of the app.
  await context.route((url) => url.origin !== BASE, (route) => route.abort());

  /** A new page, closed afterwards, with its made-up answers. */
  const onPage = async (task, viewport) => {
    const page = await context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    await task(page);
    await page.close();
  };

  // ── Starting ──
  await onPage(async (page) => {
    const progress = path.join(dataDir, "setup-progress.json");
    fs.writeFileSync(
      progress,
      JSON.stringify({ running: true, phase: "weights", percent: 42, etaSeconds: 900, message: "Downloading the music models" }),
    );
    await open(page, "/", page.getByTestId("setup-this-computer"));
    await shoot(page, "setup", [page.getByText("Setup", { exact: true }), page.getByRole("status"), page.getByTestId("setup-hosted"), page.getByTestId("setup-guide")], { pad: 24, tall: false });
    fs.rmSync(progress);
  }, { width: WIDTH, height: 680 });

  await onPage(async (page) => {
    await open(page, "/", page.getByTestId("onboarding-tour"));
    await page.getByTestId("demo-badge").waitFor();
    await shoot(page, "first-visit", [page.locator("body")], { pad: 0, tall: false });
  }, { width: WIDTH, height: 560 });
  await send("PATCH", "/api/settings", { onboardingComplete: true });

  // ── Library, before Create adds a song to it ──
  await onPage(async (page) => {
    await open(page, "/library", page.getByTestId("song-item").nth(7));
    await page.getByTestId("demo-badge").waitFor();
    await shoot(page, "library", [page.locator("header"), page.getByTestId("song-group").last()], { pad: 16 });
  });

  // ── Song page ──
  await onPage(async (page) => {
    await open(page, "/library/neon-afterglow-1", page.getByTestId("song-view"));
    await page.getByTestId("demo-badge").waitFor();
    await waveDrawn(page);
    await shoot(page, "song", [page.locator("body")], { pad: 0, tall: false });

    await page.getByTestId("align-lyrics").click();
    const timeline = page.getByTestId("section-timeline");
    await timeline.getByText("0:00", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Time the lyrics" }).waitFor();
    const verse = timeline.locator("ol > li").first();
    await shoot(page, "timing", [timeline.getByRole("heading", { name: "Sections" }), verse.locator("ul")], { pad: 8 });

    await verse.getByLabel("Lyrics in this section").fill("Street lights are blinking through the window glass\nI keep your message open, let the minutes pass");
    await shoot(page, "section", [verse]);
    await shoot(page, "longer", [page.getByTestId("extend-panel")]);

    const details = page.locator("section", { has: page.getByRole("heading", { name: "Metadata" }) });
    await page.getByTestId("suggest-titles").click();
    await page.getByRole("group", { name: "Title ideas" }).waitFor();
    await shoot(page, "titles", [details.getByRole("heading"), details.locator("#time"), details.getByRole("group", { name: "Title ideas" })], { pad: 16 });

    await page.getByTestId("generate-stems").click();
    await page.getByTestId("download-stems-zip").waitFor();
    await playersReady(page.getByTestId("stems-section").locator("audio"), 4);
    await shoot(page, "parts", [page.getByTestId("stems-section")]);

    await page.getByTestId("generate-midi").click();
    await page.getByTestId("download-midi-master").waitFor();
    await page.getByRole("button", { name: "Make the notes again" }).waitFor();
    await shoot(page, "notes", [page.getByTestId("midi-section")]);
  }, { width: WIDTH, height: 720 });

  // ── Create ──
  await onPage(async (page) => {
    await open(page, "/", page.getByTestId("improve-description"));
    await page.getByTestId("demo-badge").waitFor();
    await page.getByTestId("prompt-input").fill(PROMPT);
    await page.getByTestId("start-over").waitFor();
    const presets = page.getByRole("group", { name: "Song presets" });
    await shoot(page, "create", [page.locator("header"), presets], { pad: 12 });

    await page.locator("#vocal-language").click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    await page.getByTestId("style-tags").fill("dreamy, soft drums");
    await page.getByTestId("lyrics-input").fill(LYRICS);
    const note = page.getByText("Leave lyrics empty and Forge will write them locally.");
    await shoot(page, "lyrics", [page.locator("#instrumental"), page.getByTestId("lyrics-input"), note], { pad: 16 });

    await page.getByTestId("advanced-tab").click();
    await page.locator("#bpm").fill("96");
    await page.locator("#key-scale").click();
    await page.getByRole("option", { name: "A minor", exact: true }).click();
    await page.getByRole("button", { name: "About Time signature" }).click();
    const tip = page.getByTestId("info-tip").first();
    await tip.waitFor();
    await shoot(page, "advanced", [page.getByRole("tablist"), page.locator("#seed"), page.getByRole("tabpanel"), tip], { pad: 8, pointer: true });

    await page.getByRole("tab", { name: "Simple" }).click();
    await page.getByTestId("hidden-settings").waitFor();
    // Only the song from this page belongs in the queue.
    await page.getByRole("button", { name: "Clear finished" }).click();
    await page.getByTestId("queue-strip").waitFor({ state: "detached" });
    await page.getByTestId("forge").click();
    await page.getByTestId("job-succeeded").waitFor();
    await shoot(page, "forge", [page.getByRole("tablist"), page.getByTestId("forge"), page.getByTestId("queue-strip")]);

    await page.getByTestId("prompt-input").fill("a late-night drive song, warm bass");
    await page.getByTestId("improve-description").click();
    await page.getByTestId("draft-undo").getByRole("button", { name: "Undo" }).waitFor();
    await shoot(page, "undo", [page.locator("label[for=prompt-input]"), page.getByTestId("prompt-input"), page.getByTestId("draft-undo")], { pad: 10 });
  });

  // ── Settings ──
  await onPage(async (page) => {
    const engine = page.getByTestId("music-engine-settings");
    const section = (part) => part.locator("xpath=ancestor-or-self::section[1]");
    await pretendComputer(page);
    await open(page, "/settings", page.getByTestId("planning-advice"));
    await shoot(page, "engine", [section(engine).getByRole("heading", { name: "Engine" }), engine, page.getByTestId("test-generation")], { pad: 16 });
    await shoot(page, "this-computer", [page.getByTestId("this-computer")]);
    await shoot(page, "connection", [page.getByTestId("connection-settings")]);
    await shoot(page, "appearance", [page.getByTestId("appearance-settings")]);

    await page.getByTestId("connection-mode").click();
    await page.getByRole("option", { name: "Another service (your own key)" }).click();
    await page.getByTestId("lyric-service").click();
    await page.getByRole("option", { name: "OpenAI" }).click();
    await page.getByTestId("service-sends").waitFor();
    await shoot(page, "other-service", [page.getByTestId("connection-settings")]);

    await page.getByTestId("music-engine").click();
    await page.getByRole("option", { name: "ElevenLabs Music" }).click();
    await page.getByTestId("music-engine-status").waitFor();
    await shoot(page, "hosted-engine", [section(engine).getByRole("heading", { name: "Engine" }), engine], { pad: 16 });
  });
  await send("PATCH", "/api/settings", { connectionMode: "local", musicEngine: "local" });

  // ── Phone ──
  await onPage(async (page) => {
    await pretendPhone(page);
    await open(page, "/settings", page.getByTestId("phone-qr"));
    await shoot(page, "phone-settings", [page.getByTestId("phone-access")]);
  });
  await onPage(async (page) => {
    await page.addInitScript(() => localStorage.removeItem("wavesmith.createDraft"));
    await open(page, "/", page.getByTestId("improve-description"));
    await page.getByTestId("demo-badge").waitFor();
    await page.getByTestId("prompt-input").fill("a slow song for the last train home");
    await page.getByTestId("start-over").waitFor();
    await shoot(page, "phone-create", [page.locator("body")], { pad: 0, tall: false });
  }, { width: 390, height: 760 });

  // ── Trouble ──
  await onPage(async (page) => {
    const health = await (await fetch(`${BASE}/api/health`)).json();
    Object.assign(health.engine, { state: "offline", modelsInitialized: false, llmInitialized: false, installed: true });
    await page.route("**/api/health", (route) => route.fulfill({ json: health }));
    const banner = page.getByRole("status").filter({ hasText: "The music engine is not running." });
    await open(page, "/", banner);
    await page.getByTestId("demo-badge").waitFor();
    await shoot(page, "engine-stopped", [banner, page.getByRole("heading", { level: 1 })], { pad: 0 });
  });

  await browser.close();
  fs.mkdirSync(OUT, { recursive: true });
  for (const old of fs.readdirSync(OUT)) if (old.endsWith(".png")) fs.rmSync(path.join(OUT, old));
  for (const name of Object.keys(manifest)) fs.copyFileSync(path.join(shots, `${name}.png`), path.join(OUT, `${name}.png`));
  fs.writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const bytes = Object.keys(manifest).reduce((sum, name) => sum + fs.statSync(path.join(OUT, `${name}.png`)).size, 0);
  console.log(`${Object.keys(manifest).length} pictures in public/guide, ${(bytes / 1e6).toFixed(1)} MB`);
} catch (err) {
  console.error(err);
  console.error("The pictures in public/guide were not changed.");
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await serverGone;
}

/**
 * Settings with an engine installed, which demo mode does not have. The example
 * is a Mac with 24 GB. What it says about that Mac comes from the app's own rules.
 */
async function pretendComputer(page) {
  const report = await (await fetch(`${BASE}/api/system`)).json();
  const memoryGb = 24;
  const own = { ...engineTierFor(18), usableGb: 18 };
  const advice = advisePlanning({ own, gpu: "apple", estimatedGb: 18, memoryGb });
  const standard = report.planning.models.find((model) => !model.separate).name;
  const loaded = { state: "ready", llmInitialized: true, loadedModel: "acestep-v15-turbo", loadedLmModel: standard };
  Object.assign(report, { demo: false, chip: "Apple M3", memoryGb, gpu: { kind: "apple", name: "Built in, shares the memory" } });
  Object.assign(report.engine, advice, { installed: true, checkFailed: false, inUse: describeInUse(true, loaded), loaded: standard });
  for (const model of report.planning.models) {
    Object.assign(model, {
      state: model.separate ? "missing" : "ready",
      larger: largerThanSuggested(model.name, advice),
      downloadRefusal: downloadRefusal(model.name, advice),
    });
  }
  await page.route("**/api/system", (route) => route.fulfill({ json: report }));
}

/** Phone access that is on, without opening a door. 100.100.100.100 is Tailscale's own service address, never a computer's. */
async function pretendPhone(page) {
  const url = "http://100.100.100.100:8787";
  const code = "ABCD-EFGH";
  const status = {
    enabled: true,
    listening: true,
    error: null,
    port: 8787,
    mode: "tailscale",
    lan: false,
    urls: [url],
    invite: {
      code,
      url: `${url}/pair?code=${code}`,
      qrSvg: await QRCode.toString(`${url}/pair?code=${code}`, { type: "svg", margin: 1, color: { dark: "#1c1917", light: "#fafaf9" } }),
      expiresAt: NOW + 10 * 60_000,
    },
    devices: [{ id: "example", label: "iPhone", createdAt: NOW - 86_400_000, lastSeenAt: NOW - 3_600_000, lastAddress: null, userAgent: null }],
    via: "mac",
  };
  await page.clock.setFixedTime(NOW);
  await page.route("**/api/phone", (route) => route.fulfill({ json: status }));
}
