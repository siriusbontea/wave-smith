/**
 * e2e/lyric-services.spec.ts — "Another service (your own key)" in Settings and
 * on Create. No company is contacted: OpenAI is only set up, never asked, and
 * the song comes from a small server this test runs on 127.0.0.1.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, type Response, test } from "@playwright/test";
import { dismissTourIfPresent } from "./helpers";

const KEY = "sk-e2e-do-not-leak-K8w2";
const HEADERS = {
  "Content-Type": "application/json",
  "x-wavesmith-request": "1",
  Origin: "http://127.0.0.1:3100",
};

const patch = (page: Page, data: unknown) => page.request.patch("/api/settings", { data, headers: HEADERS });

/** Everything the browser receives from the app after this call, as text. */
function record(page: Page): () => Promise<string> {
  const bodies: Promise<string>[] = [];
  page.on("response", (res: Response) => {
    if (res.url().startsWith("http://127.0.0.1:3100/")) bodies.push(res.text().catch(() => ""));
  });
  return async () => (await Promise.all(bodies)).join("\n");
}

async function choose(page: Page, menu: string, option: string) {
  await page.getByTestId(menu).click();
  await page.getByRole("option", { name: option }).click();
}

test.beforeEach(async ({ page }) => {
  await dismissTourIfPresent(page);
});

// The suite shares one server. Leave it local, with no keys and no address.
test.afterEach(async ({ page }) => {
  const settings = [
    { connectionMode: "local", lyricsPolicy: "standard", serviceSetup: { service: "openai", clearApiKey: true } },
    { serviceSetup: { service: "custom", clearApiKey: true, address: "", model: "" } },
  ];
  for (const body of settings) expect((await patch(page, body)).ok()).toBe(true);
});

test("a key can be saved for OpenAI and never comes back", async ({ page }) => {
  await page.goto("/settings");
  await choose(page, "connection-mode", "Another service (your own key)");
  const panel = page.getByTestId("other-service");
  await expect(page.getByLabel("xAI API key")).toHaveCount(0);

  await choose(page, "lyric-service", "OpenAI");
  // Said before there is a key.
  await expect(page.getByTestId("service-sends")).toContainText("your prompt is sent to OpenAI");
  await expect(page.getByTestId("service-sends")).toContainText("including any lyrics you typed");
  await expect(page.getByTestId("service-sends")).toContainText("the Explicit choice");
  await expect(page.getByTestId("service-rules")).toContainText("may refuse");
  await expect(page.getByTestId("service-rules")).toContainText("Wavesmith adds no filter of its own");
  await expect(panel.getByRole("link", { name: "Read OpenAI's rules" })).toHaveAttribute("href", /^https:\/\/openai\.com\//);
  await expect(panel.getByRole("link", { name: "Get a key from OpenAI" })).toHaveAttribute("href", /^https:\/\//);
  await expect(page.getByTestId("service-status")).toContainText("no API key is set");

  const received = record(page);
  await page.getByLabel("OpenAI API key").fill(KEY);
  await page.getByTestId("service-save").click();
  await expect(page.getByTestId("service-key-note")).toContainText("ends in K8w2");
  await expect(page.getByTestId("service-status")).toContainText("Set up.");
  await expect(page.getByLabel("OpenAI API key")).toHaveValue("");
  expect(await page.content()).not.toContain(KEY);

  await page.reload();
  await expect(page.getByTestId("service-key-note")).toContainText("ends in K8w2");
  expect(await page.content()).not.toContain(KEY);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Write with OpenAI" })).toBeVisible();
  expect(await page.content()).not.toContain(KEY);
  for (const url of ["/api/settings", "/api/health", "/api/library/export", "/settings"]) {
    expect(await (await page.request.get(url)).text()).not.toContain(KEY);
  }
  const all = await received();
  expect(all).toContain("K8w2"); // the recorder did see the settings replies
  expect(all).not.toContain(KEY);

  await page.goto("/settings");
  await choose(page, "lyrics-policy", "Unrestricted (local only)");
  await expect(page.getByTestId("service-status")).toContainText("not used while lyrics are unrestricted");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Generate lyrics" })).toBeVisible();
  await expect(page.getByText("OpenAI is not used")).toBeVisible();

  // Back to local: the saved key is still listed, and can be removed from there.
  await page.goto("/settings");
  await choose(page, "connection-mode", "Local only");
  const unused = page.getByTestId("unused-keys");
  await expect(unused).toContainText("OpenAI (ends in K8w2)");
  await unused.getByRole("button", { name: "Remove saved OpenAI key" }).click();
  await expect(unused).toHaveCount(0);
});

test("a double click asks once, and a reload stops the request", async ({ page }) => {
  let arrived = 0;
  let dropped = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    arrived += 1;
    // Never answers. "close" before an answer means Wavesmith hung up.
    res.on("close", () => (dropped += 1));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const ready = await patch(page, {
      connectionMode: "service",
      lyricService: "custom",
      serviceSetup: { service: "custom", address: `http://127.0.0.1:${port}/v1`, model: "m" },
    });
    expect(ready.ok()).toBe(true);
    for (const round of [1, 2]) {
      await page.goto("/");
      await page.getByTestId("prompt-input").fill("paper boats");
      const button = page.getByRole("button", { name: "Write with your custom service" });
      await expect(button).toBeEnabled();
      // Two clicks with no time for a render between them.
      await button.evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
      });
      await expect.poll(() => arrived).toBe(round);
      // Round 1 reloads the page, round 2 moves to another page of the app.
      if (round === 1) await page.reload();
      else await page.getByRole("link", { name: "Library", exact: true }).click();
      await expect.poll(() => dropped).toBe(round);
    }
    expect(arrived).toBe(2);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a server on this computer writes the lyrics, and a failure falls back", async ({ page }) => {
  const calls: Array<{ url?: string; auth?: string; body: string }> = [];
  let status = 200;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      calls.push({ url: req.url, auth: req.headers.authorization, body });
      const content = JSON.stringify({ lyrics: "[verse]\nPaper boats\n[chorus]\nRow", bpm: 84, structure: "verse-chorus" });
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await page.goto("/settings");
    await choose(page, "connection-mode", "Another service (your own key)");
    await choose(page, "lyric-service", "Custom address");

    await page.getByLabel("Address").fill("http://127.0.0.1:3100/v1");
    await page.getByTestId("service-save").click();
    await expect(page.getByText("Port 3100 belongs to Wavesmith itself")).toBeVisible();

    await page.getByLabel("Address").fill(`http://127.0.0.1:${port}/v1/`);
    await page.getByRole("textbox", { name: "Model" }).fill("local-model");
    await page.getByLabel("API key (if the server needs one)").fill(KEY);
    await page.getByTestId("service-save").click();
    await expect(page.getByTestId("service-status")).toContainText("Set up.");
    expect(calls).toHaveLength(0);

    await page.goto("/");
    await page.getByTestId("prompt-input").fill("paper boats");
    await page.getByRole("button", { name: "Write with your custom service" }).click();
    await expect(page.getByTestId("lyrics-input")).toHaveValue(/Paper boats/);
    await expect(page.getByText("Plan from your custom service: verse-chorus · 84 bpm")).toBeVisible();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "/v1/chat/completions", auth: `Bearer ${KEY}` });
    expect(calls[0]!.body).toContain("local-model");

    status = 401;
    await page.getByRole("button", { name: "Write with your custom service" }).click();
    await expect(page.getByTestId("lyrics-input")).toHaveValue(/Mock lyrics/);
    await expect(
      page.getByText("Your custom service rejected the API key. The local writer wrote these lyrics instead.").first(),
    ).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
