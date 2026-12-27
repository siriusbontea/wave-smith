/**
 * Rewriting one section of a timed song, key by key as a person types. What counts
 * is the request the page sends: the words as typed, and the time of the section.
 * The song and its times are made up, and stored the way "Time the lyrics" stores them.
 */
import { expect, test, type Page } from "@playwright/test";
import { dismissTourIfPresent, madeUpSong } from "./helpers";

const LYRICS = "[verse 1]\nRain on the glass\nNobody home\n\n[chorus]\nHold the line\nHold it tight\n\n[verse 2]\nTrains in the dark\nLights going by";
const VERSE_1 = { startS: 20.4, endS: 37.9 };
const CHORUS = { startS: 60.2, endS: 79.6 };
const VERSE_2 = { startS: 82.3, endS: 111.7 };

type Line = [text: string, startS: number, endS: number, estimated?: true];
const HEARD: Line[] = [
  ["Rain on the glass", 20.4, 27.1], ["Nobody home", 30.2, 37.9],
  ["Hold the line", 60.2, 66.5], ["Hold it tight", 70.1, 79.6],
  ["Trains in the dark", 82.3, 90.8], ["Lights going by", 95.5, 111.7],
];

interface Sent {
  action: string;
  lyrics: string;
  startS: number;
  endS: number;
  sectionLabel: string;
}

/** Opens the song. `sent` fills with what the page asks for. */
async function openTimed(page: Page, lines = HEARD, more: Record<string, unknown> = {}): Promise<Sent[]> {
  await dismissTourIfPresent(page);
  const id = await madeUpSong(page, "Timed", {
    lyrics: LYRICS,
    durationS: 120,
    lrc: "x",
    lyricTimings: {
      source: "aligned",
      lines: lines.map(([text, startS, endS, estimated]) => ({
        text, startS, endS, words: [], ...(estimated ? { estimated } : {}),
      })),
    },
    ...more,
  });
  const sent: Sent[] = [];
  await page.route(`**/api/songs/${id}/edit`, (route) => {
    sent.push(route.request().postDataJSON() as Sent);
    return route.fulfill({ status: 202, json: { jobId: `job-${sent.length}`, merged: false } });
  });
  // Each edit is done at once, so that the next button can be pressed.
  await page.route("**/api/jobs", (route) =>
    route.fulfill({
      json: {
        jobs: sent.map((_, i) => ({
          id: `job-${i + 1}`, type: "generate", label: "Timed", editKind: "repaint", status: "succeeded", progress: 1, stage: null,
          error: null, songId: null, result: null, createdAt: i, startedAt: i, finishedAt: i,
        })),
      },
    }),
  );
  await page.goto(`/library/${id}`);
  await expect(page.getByTestId("section-timeline")).toBeVisible();
  return sent;
}

const box = (page: Page, index: number) => page.locator(`#section-${index}`);

async function regenerate(page: Page, index: number, sent: Sent[]): Promise<Sent> {
  const before = sent.length;
  await page.getByTestId(`regenerate-section-${index}`).click();
  await expect.poll(() => sent.length).toBe(before + 1);
  return sent[before]!;
}

test("words typed key by key arrive as typed", async ({ page }) => {
  const sent = await openTimed(page);
  const verse = box(page, 0);
  await verse.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await expect(verse).toHaveValue("");
  await page.keyboard.type("Slow ");
  await expect(verse).toHaveValue("Slow ");
  await page.keyboard.type("river");
  await page.keyboard.press("Enter");
  await expect(verse).toHaveValue("Slow river\n");
  await page.keyboard.type("runs home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(verse).toHaveValue("Slow river\nruns home\n\n");
  await page.keyboard.type("to me");
  await expect(verse).toHaveValue("Slow river\nruns home\n\nto me");
  await expect(verse).toBeFocused();

  const request = await regenerate(page, 0, sent);
  expect(request).toMatchObject({ action: "repaint", sectionLabel: "Verse 1", ...VERSE_1 });
  expect(request.lyrics).toBe(LYRICS.replace("Rain on the glass\nNobody home", "Slow river\nruns home\n\nto me"));
});

test("words typed key by key at the end of the last line, and in the middle", async ({ page }) => {
  await openTimed(page);
  const last = box(page, 2);
  await last.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" all night ");
  await expect(last).toHaveValue("Trains in the dark\nLights going by all night ");
  await page.keyboard.press("Enter");
  await page.keyboard.type("long");
  await expect(last).toHaveValue("Trains in the dark\nLights going by all night \nlong");
  // Into the middle: the cursor stays where it is, four letters into the line above.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("t and nigh");
  await expect(last).toHaveValue("Trains in the dark\nLight and nights going by all night \nlong");
  await expect(page.getByTestId("song-lyrics")).toHaveValue(/Light and nights going by all night \nlong$/);
});

test("the lyrics under Song details take words typed key by key, with an empty line between sections", async ({ page }) => {
  await openTimed(page);
  const all = page.getByTestId("song-lyrics");
  await all.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[outro]");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Good night ");
  await expect(all).toHaveValue(`${LYRICS}\n\n[outro]\nGood night `);
  await expect(box(page, 3)).toHaveValue("Good night ");
});

test("pasted words stay as they are, and saving tidies them", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const sent = await openTimed(page);
  let saved: Record<string, unknown> = {};
  await page.route("**/api/songs/made-up-song", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    saved = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ json: {} });
  });
  const pasted = "Pasted one  \n\nPasted two\n";
  await page.evaluate((text) => navigator.clipboard.writeText(text), pasted);
  const chorus = box(page, 1);
  await chorus.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+V");
  await expect(chorus).toHaveValue(pasted);
  expect((await regenerate(page, 1, sent)).lyrics).toContain("[chorus]\nPasted one\n\nPasted two\n");
  await expect(chorus).toHaveValue(pasted);

  await page.locator("#title").fill("New name ");
  await expect(page.locator("#title")).toHaveValue("New name ");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => saved.title).toBe("New name");
  expect(saved.lyrics).toContain("[chorus]\nPasted one\n\nPasted two\n");
  await expect(page.locator("#title")).toHaveValue("New name");
});

for (const [what, words] of [
  ["fewer lines", "One line"],
  ["more lines", "One\nTwo\nThree\nFour\nFive"],
  ["no lines", ""],
] as const) {
  test(`a section keeps its own window with ${what}`, async ({ page }) => {
    const sent = await openTimed(page);
    const card = page.getByTestId("section-1-card");
    await box(page, 1).fill(words);
    await expect(card.getByTestId("sung-now")).toBeVisible();
    await expect(card).toContainText("Hold the line"); // what the recording has there
    expect(await regenerate(page, 1, sent)).toMatchObject({ sectionLabel: "Chorus", ...CHORUS });
    await expect(page.getByTestId("section-timeline")).toContainText("Cuts follow the timed vocal.");
    await expect(page.getByTestId("section-place")).toHaveCount(0);
  });
}

test("the other sections keep their times while one is edited", async ({ page }) => {
  const sent = await openTimed(page);
  await box(page, 0).fill("New\nwords\nin\nthe\nfirst\nverse");
  expect(await regenerate(page, 1, sent)).toMatchObject(CHORUS);
  expect(await regenerate(page, 2, sent)).toMatchObject(VERSE_2);
});

test("a renamed section and the other sections keep their times", async ({ page }) => {
  const sent = await openTimed(page);
  await page.getByTestId("song-lyrics").fill(LYRICS.replace("[chorus]", "[bridge]"));
  expect(await regenerate(page, 1, sent)).toMatchObject({ sectionLabel: "Bridge", ...CHORUS });
  expect(await regenerate(page, 2, sent)).toMatchObject(VERSE_2);
});

test("a new section says that its place is not known, and the other sections keep their times", async ({ page }) => {
  const sent = await openTimed(page);
  const all = page.getByTestId("song-lyrics");
  await all.fill(LYRICS.replace("[chorus]", "[bridge]\nBrand new words\n\n[chorus]"));
  const timeline = page.getByTestId("section-timeline");
  await expect(page.getByTestId("section-1-card").getByTestId("section-place")).toContainText("can't tell where this one is");
  await expect(page.getByTestId("section-place")).toHaveCount(1);
  await expect(timeline).toContainText("only in sections where a line was heard");
  await expect(timeline).not.toContainText("Cuts follow the timed vocal.");
  expect(await regenerate(page, 0, sent)).toMatchObject(VERSE_1);
  expect(await regenerate(page, 2, sent)).toMatchObject(CHORUS);
  expect(await regenerate(page, 3, sent)).toMatchObject(VERSE_2);

  // One section less.
  await all.fill(LYRICS.replace("[chorus]\nHold the line\nHold it tight\n\n", ""));
  await expect(page.getByTestId("section-place")).toHaveCount(0);
  expect(await regenerate(page, 1, sent)).toMatchObject({ sectionLabel: "Verse 2", ...VERSE_2 });

  // Nothing left of what was timed.
  await all.fill("[a]\nOther\n[b]\nWords");
  await expect(timeline).toContainText("changed too much since they were timed");
});

test("a song timed by an older version and rewritten since sends no wrong time", async ({ page }) => {
  // No lyrics stored with the times. As many lines as were timed: the verse has one less, the chorus one more.
  const rewritten = LYRICS.replace("Rain on the glass\nNobody home", "Only one").replace("Hold it tight", "Hold it tight\nAnd hold on");
  const sent = await openTimed(page, HEARD, { lyrics: rewritten });
  const timeline = page.getByTestId("section-timeline");
  await expect(timeline).not.toContainText("Cuts follow the timed vocal.");
  for (const index of [0, 1]) {
    await expect(page.getByTestId(`section-${index}-card`).getByTestId("section-place")).toContainText("can't tell where this one is");
  }
  await expect(page.getByTestId("section-2-card").getByTestId("section-place")).toHaveCount(0);
  expect(await regenerate(page, 2, sent)).toMatchObject(VERSE_2);
  // Not the lines 2 to 4 of the recording, which begin in the verse. The estimate from the tags, as the page says.
  const chorus = await regenerate(page, 1, sent);
  expect(chorus).toMatchObject({ startS: 20, endS: 80 });
});

test("a typed space that saving would erase does not count as unsaved", async ({ page }) => {
  await openTimed(page);
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  const save = page.getByRole("button", { name: "Save lyrics" });
  const last = box(page, 2);
  await last.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("x");
  await expect(save).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.type(" ");
  await expect(last).toHaveValue("Trains in the dark\nLights going by ");
  await expect(save).toHaveCount(0);
  await page.locator("#title").fill("Timed ");
  await page.getByRole("link", { name: /Back to library/ }).click();
  await expect(page).toHaveURL(/\/library$/);
  expect(asked).toEqual([]);

  // A real change still asks, and stays.
  await openTimed(page);
  await box(page, 2).fill("Trains in the dark\nLights going by now");
  await page.getByRole("link", { name: /Back to library/ }).click();
  await expect.poll(() => asked).toEqual(["You have unsaved changes. Leave without saving?"]);
  await expect(page).toHaveURL(/made-up-song$/);
});

test("a section with no heard line does not claim a timed cut", async ({ page }) => {
  await openTimed(page, HEARD.map(([text, start, end], i): Line => (i === 2 || i === 3 ? [text, start, end, true] : [text, start, end])));
  const timeline = page.getByTestId("section-timeline");
  await expect(page.getByTestId("section-1-card").getByTestId("section-place")).toContainText("No line of this section was heard clearly");
  await expect(page.getByTestId("section-place")).toHaveCount(1);
  await expect(timeline).not.toContainText("Cuts follow the timed vocal.");
  await expect(timeline).not.toContainText("Cuts follow the timed vocal, except");
});

test("music keeps playing when the page of another song opens", async ({ page }) => {
  await dismissTourIfPresent(page);
  const id = await madeUpSong(page, "Being read");
  // The song that plays, from the library's first card.
  const playing = { id: "playing-song", title: "Playing", prompt: "x", lyrics: null, tags: [], bpm: null, keyScale: null, timeSignature: null, durationS: 10, seed: null, model: "demo", variationGroupId: "playing-song", audioPath: "playing-song/master.mp3", lrc: null, qualityScore: null, artSeed: "p", favorite: false, createdAt: 1 };
  const read = { ...playing, id, title: "Being read", variationGroupId: id, audioPath: `${id}/master.mp3` };
  await page.route(/\/api\/songs(\?.*)?$/, (route) => route.fulfill({ json: { songs: [playing, read], total: 2 } }));
  await page.route("**/api/audio/playing-song/**", (route) => route.fulfill({ path: "public/demo-clip.mp3", contentType: "audio/mpeg" }));
  await page.goto("/library");
  const player = page.getByTestId("mini-player");
  await page.getByTestId("song-item").filter({ hasText: "Playing" }).locator("..").getByTestId("play-button").click();
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
  // How far the song is, in percent. A song that stopped or began again does not get past it.
  const position = async () => Number(await player.getByRole("slider").getAttribute("aria-valuenow"));
  await expect.poll(position).toBeGreaterThan(0);
  const before = await position();

  await page.getByTestId("song-item").filter({ hasText: "Being read" }).click();
  await expect(page.getByTestId("song-view")).toBeVisible();
  await expect(page.getByTestId("other-song-in-player")).toContainText("“Playing” is in the player");
  await expect(player).toContainText("Playing");
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
  const opened = await position();
  expect(opened).toBeGreaterThanOrEqual(before);
  await expect.poll(position).toBeGreaterThan(opened);
  // Its waveform is drawn all the same.
  await expect
    .poll(() =>
      page.getByTestId("waveform").evaluate((el) => {
        const canvases = [...(el.querySelector("div")?.shadowRoot?.querySelectorAll("canvas") ?? [])];
        return canvases.some((c) => c.width > 0 && c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((v) => v > 0));
      }),
    )
    .toBe(true);
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();

  await page.getByTestId("song-play").click();
  await expect(page.getByTestId("other-song-in-player")).toHaveCount(0);
  await expect(player).toContainText("Being read");
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
});
