#!/usr/bin/env node
/**
 * scripts/guide-shots.mjs — takes every picture in the Guide (app/guide), and those in the README.
 *
 *   wavesmith stop               if Wavesmith runs from this folder
 *   pnpm build                   once, and again after a screen has changed
 *   pnpm guide:shots             the Guide's, into public/guide
 *   pnpm guide:shots --readme    the README's, into docs/screenshots
 *
 * Starts its own copy of the built app in demo mode on 127.0.0.1:3190, with a
 * new library in a temporary folder (TMPDIR), and removes both at the end. It
 * never touches your songs, needs no engine and no network, and can be run
 * again at any time. The pictures are replaced only after all of them were taken. PLAYWRIGHT_BROWSERS_PATH is respected.
 *
 * A build replaces the one a running Wavesmith is using, so stop that first.
 *
 * What is made up here, so that nothing about this computer is in a picture:
 * the songs (put in through the app's own library import), the setup progress,
 * a stopped engine, the computer in Settings, a newer version, and the phone's address and code.
 *
 * Pictures: dark, 2x, with their sizes in public/guide/manifest.json, which the
 * page reads. To add one: take it here, run this, then use its name in
 * app/guide/page.tsx. The README's show whole windows, dark and light, in their own
 * sizes. phone-pair.png is not taken here: that page comes from the phone door, which
 * stays closed.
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
const README = process.argv.includes("--readme");
const OUT = README ? path.join(ROOT, "docs", "screenshots") : path.join(ROOT, "public", "guide");
const PORT = 3190;
const BASE = `http://127.0.0.1:${PORT}`;
/** The width where the library has four columns and every page is one column. */
const WIDTH = 800;
/** The phone page is taken at this moment, so its countdown is always the same. */
const NOW = Date.UTC(2026, 11, 20, 18, 0);

// ── The app ─────────────────────────────────────────────────────────────────

if (!fs.existsSync(path.join(ROOT, ".next", "BUILD_ID"))) fail("There is no build. Run: pnpm build");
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
/** Text that must not be in a picture: this computer's folders and names. */
const PRIVATE = [
  ...[os.homedir(), work, os.tmpdir(), "/Users/", "/home/", "/Volumes/"].filter((s) => s.length > 3).map((s) => ({ what: "a folder of this computer", in: (words) => words.includes(s) })),
  // As whole words, so that a computer named "studio" does not stop at "studios". A name that is one plain
  // word can stand on a page by itself, so it counts only with its ending ("studio.local").
  ...computerNames().map((s) => ({ what: "the network name of this computer", in: (words) => wholeWord(s).test(words) })),
];

function computerNames() {
  const full = os.hostname();
  const short = full.split(".")[0];
  // "Adas-MacBook-Pro" is a name. "library" could be a word on the page.
  const isName = /[-_\d]/.test(short) && short.length > 3;
  return [...new Set([...(full !== short ? [full] : []), `${short}.local`, ...(isName ? [short] : [])])];
}

function wholeWord(text) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
}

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
async function shoot(page, name, parts, { pad = 12, tall = true, pointer = false, at = null, whole = false } = {}) {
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
  // Below the header, which stays in view.
  if (at) await at.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70));
  const { width, height } = page.viewportSize();
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()));
  if (boxes.some((box) => !box)) throw new Error(`${name}: a part of the picture is not on the page.`);
  const left = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)) - pad));
  const top = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y)) - pad));
  const right = Math.min(width, Math.ceil(Math.max(...boxes.map((b) => b.x + b.width)) + pad));
  const bottom = Math.min(height, Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + pad));
  const clip = whole ? { x: 0, y: 0, width, height } : { x: left, y: top, width: right - left, height: bottom - top };

  const words = await page.evaluate((c) => {
    const inside = (el) => {
      // What is behind a closed "Details" has a place on the page, and is not in the picture.
      if (!el.checkVisibility()) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > c.x && r.left < c.x + c.width && r.bottom > c.y && r.top < c.y + c.height;
    };
    return [...document.body.querySelectorAll("*")]
      .filter(inside)
      .flatMap((el) => [el.value, ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data)])
      .filter((text) => typeof text === "string")
      .join("\n");
  }, clip);
  // Which rule, not the text itself: this can end in a report.
  const found = PRIVATE.filter((rule) => rule.in(words));
  if (found.length) throw new Error(`${name}: the picture would show ${found[0].what}.`);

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
  if ((await (await fetch(`${BASE}/api/health`)).json()).mockEngine !== true) {
    throw new Error("The app did not start in demo mode.");
  }
  await fillLibrary();
  console.log("Taking the Guide's pictures in demo mode");
  browser = await chromium.launch();
  const newContext = async (theme, viewport, deviceScaleFactor) => {
    const made = await browser.newContext({ viewport, deviceScaleFactor, colorScheme: theme, reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" });
    await made.addInitScript((mode) => localStorage.setItem("theme", mode), theme);
    // Everything comes from this copy of the app.
    await made.route((url) => url.origin !== BASE, (route) => route.abort());
    return made;
  };
  if (README) await readmePictures(newContext);
  else await guidePictures(await newContext("dark", { width: WIDTH, height: 700 }, 2));

  await browser.close();
  fs.mkdirSync(OUT, { recursive: true });
  if (!README) for (const old of fs.readdirSync(OUT)) if (old.endsWith(".png")) fs.rmSync(path.join(OUT, old));
  for (const name of Object.keys(manifest)) fs.copyFileSync(path.join(shots, `${name}.png`), path.join(OUT, `${name}.png`));
  if (!README) fs.writeFileSync(path.join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const bytes = Object.keys(manifest).reduce((sum, name) => sum + fs.statSync(path.join(OUT, `${name}.png`)).size, 0);
  console.log(`${Object.keys(manifest).length} pictures in ${path.relative(ROOT, OUT)}, ${(bytes / 1e6).toFixed(1)} MB`);
} catch (err) {
  console.error(err);
  console.error(`The pictures in ${path.relative(ROOT, OUT)} were not changed.`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await serverGone;
}

/** Whole windows, as a reader of the README sees the app. */
async function readmePictures(newContext) {
  await send("PATCH", "/api/settings", { onboardingComplete: true });
  const wide = { width: 1440, height: 900 };
  const narrow = { width: 390, height: 844 };
  const song = "/library/neon-afterglow-1";
  const take = async (context, name, route, ready, act = async () => null) => {
    const page = await context.newPage();
    await open(page, route, ready(page));
    await page.getByTestId("demo-badge").waitFor();
    const at = await act(page);
    await shoot(page, name, [page.locator("header")], { pad: 0, tall: false, at, whole: true });
    await page.close();
  };
  const songView = (page) => page.getByTestId("song-view");
  const drawn = async (page) => {
    await waveDrawn(page);
    return null;
  };
  const filled = async (page) => {
    await page.getByTestId("prompt-input").fill(PROMPT);
    await page.getByTestId("lyrics-input").fill(LYRICS);
    await page.getByTestId("start-over").waitFor();
    await page.locator("h1").click();
    return null;
  };

  const dark = await newContext("dark", wide, 1);
  await take(dark, "library-dark", "/library", (page) => page.getByTestId("song-item").nth(7));
  await take(dark, "song-dark", song, songView, drawn);
  await take(dark, "create-dark", "/", (page) => page.getByTestId("improve-description"), filled);
  await take(dark, "sections-dark", song, songView, async (page) => {
    await page.getByTestId("align-lyrics").click();
    await page.getByTestId("section-timeline").getByText("0:00", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Time the lyrics" }).waitFor();
    return page.getByTestId("section-timeline");
  });
  await take(dark, "extend-dark", song, songView, async (page) => page.getByTestId("extend-panel"));
  await take(dark, "stems-dark", song, songView, async (page) => {
    await page.getByTestId("generate-stems").click();
    await page.getByTestId("download-stems-zip").waitFor();
    await playersReady(page.getByTestId("stems-section").locator("audio"), 4);
    await page.getByTestId("generate-midi").click();
    await page.getByTestId("download-midi-master").waitFor();
    await page.getByRole("button", { name: "Make the notes again" }).waitFor();
    return page.getByTestId("stems-section");
  });
  await send("PATCH", "/api/settings", { connectionMode: "grok" });
  await take(dark, "settings-dark", "/settings", (page) => page.getByLabel("xAI API key"), async (page) => {
    await page.getByTestId("planning-advice").waitFor();
    return page.getByTestId("connection-settings");
  });
  await send("PATCH", "/api/settings", { connectionMode: "local" });
  const closed = await newContext("dark", { width: 1280, height: 900 }, 1);
  await closed.route("**/api/phone", (route) =>
    route.fulfill({
      json: {
        enabled: true, listening: false, port: 8787, mode: "tailscale", lan: false, urls: [], invite: null, devices: [], via: "mac",
        // What lib/phone/bind.ts says.
        error: "Tailscale isn't running on this computer, so the phone door stayed closed. Open the Tailscale app and sign in. This page checks again on its own.",
      },
    }),
  );
  await take(closed, "phone-pair-mac", "/settings", (page) => page.getByTestId("phone-recheck"), async (page) => {
    await page.getByTestId("planning-advice").waitFor();
    return null;
  });

  const light = await newContext("light", wide, 1);
  await take(light, "library-light", "/library", (page) => page.getByTestId("song-item").nth(7));
  await take(light, "song-light", song, songView, drawn);

  const phone = await newContext("dark", narrow, 2);
  await take(phone, "create-phone", "/", (page) => page.getByTestId("improve-description"));
  await take(phone, "song-phone", song, songView, drawn);
  const paired = await newContext("dark", narrow, 2);
  const health = await (await fetch(`${BASE}/api/health`)).json();
  await paired.route("**/api/health", (route) => route.fulfill({ json: { ...health, phone: { enabled: true, listening: true } } }));
  await take(paired, "phone-create", "/", (page) => page.getByText("Phone on"));
}

async function guidePictures(context) {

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
      JSON.stringify({ running: true, phase: "weights", percent: 42, etaSeconds: 900, message: "Downloading the music models, part 1 of 2 (10 of 15 GB, one time)" }),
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

    const details = page.locator("section", { has: page.getByRole("heading", { name: "Song details" }) });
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
    await pretendUpdate(page);
    await page.reload();
    await page.getByTestId("update-offer").waitFor();
    await shoot(page, "updates", [page.getByTestId("updates")]);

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

/** A newer version that was found. Nobody is asked: the versions and the days are made up. */
async function pretendUpdate(page) {
  const view = {
    build: null,
    version: { number: "0.1.0", date: "2026-12-01", commit: null },
    place: { name: "github.com", local: false },
    answer: { at: Date.now(), status: "newer", name: "newer", date: "2026-12-20", message: "A newer version is available, from 2026-12-20.", old: false },
    checking: false, unfinished: null, running: null, outcome: null, blocked: null, downloading: false,
    daily: { on: false, blocked: null },
  };
  await page.route("**/api/update", (route) => route.fulfill({ json: view }));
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
