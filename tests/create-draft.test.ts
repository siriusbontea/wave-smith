/**
 * The unsent song on Create: what is kept in the browser, what is believed when
 * it is read back, and what Undo puts back.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_KEY, EMPTY_DRAFT, hiddenSettings, KEPT_CHARS, MAX_STEPS, nextStep, NO_SETTINGS, readDraft, readSteps, songSettings, stepText, useCreateDraft } from "@/lib/create/draft";

const stored = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};
const draft = () => useCreateDraft.getState();
const kept = () => readDraft(stored.get(DRAFT_KEY) ?? null);

beforeEach(() => {
  stored.clear();
  vi.stubGlobal("window", { localStorage });
  useCreateDraft.setState(useCreateDraft.getInitialState(), true);
});

describe("reading a stored draft", () => {
  it("keeps every field it can show, and drops the rest", () => {
    const mine = { ...EMPTY_DRAFT, prompt: "rain", lyrics: "[verse]\nHi", vocalLanguage: "ru", duration: "60", variations: 4, tab: "simple" as const };
    expect(readDraft(JSON.stringify({ ...mine, other: "x" }))).toEqual(mine);
    expect(
      readDraft(JSON.stringify({ prompt: 7, lyrics: null, vocalLanguage: "xx", duration: "9", variations: 99, keyScale: "H major", timeSignature: "7", tab: "x" })),
    ).toEqual(EMPTY_DRAFT);
    for (const raw of [null, "", "{", "[]", "3", '"x"', "null"]) expect(readDraft(raw)).toEqual(EMPTY_DRAFT);
  });

  it("keeps text beyond what Forge uses, and cuts only what is far too long", () => {
    const long = "x".repeat(12_000);
    draft().set({ prompt: long, lyrics: long });
    expect(kept()).toMatchObject({ prompt: long, lyrics: long });
    const huge = "x".repeat(1_800_000);
    expect(readDraft(JSON.stringify({ lyrics: huge })).lyrics).toHaveLength(KEPT_CHARS);
    draft().set({ lyrics: huge });
    draft().clear();
    expect(stored.get(DRAFT_KEY)!.length).toBeLessThan(2 * KEPT_CHARS);
    expect(draft().past[0]!.values.lyrics).toBe(huge); // whole until the page is closed
  });

  it("believes only steps it could have written", () => {
    for (const past of [null, "x", {}, [null, 3, {}, { values: null }, { values: { prompt: 4 } }]]) {
      expect(readSteps(JSON.stringify({ past }))).toEqual([]);
    }
    for (const raw of [null, "{", "[]", "3"]) expect(readSteps(raw)).toEqual([]);
    expect(readSteps(JSON.stringify({ past: Array(50).fill({ values: { prompt: "x" } }) }))).toHaveLength(MAX_STEPS);
    expect(readSteps(JSON.stringify({ future: [{ values: { prompt: "x" }, fresh: "yes", notice: 3 }] }), "future")).toMatchObject([
      { values: { prompt: "x" }, fresh: false, notice: null },
    ]);
  });
});

describe("settings behind the other tab", () => {
  it("names exactly what is sent", () => {
    const waltz = { ...EMPTY_DRAFT, bpm: "84", keyScale: "F minor", timeSignature: "6", seed: "7", duration: "60" };
    expect(songSettings(waltz)).toEqual({ bpm: 84, keyScale: "F minor", timeSignature: "6", seed: 7, durationS: 60 });
    expect(hiddenSettings(waltz)).toBe("84 BPM, F minor, 6/8, seed 7");
    // Out of range: the line has the number that is sent.
    expect(songSettings({ ...EMPTY_DRAFT, bpm: "5" })).toEqual({ bpm: 30 });
    expect(hiddenSettings({ ...EMPTY_DRAFT, bpm: "5" })).toBe("30 BPM");
    expect(songSettings({ ...EMPTY_DRAFT, bpm: " ", seed: "x" })).toEqual({});
    expect(hiddenSettings({ ...EMPTY_DRAFT, bpm: " ", seed: "x" })).toBeNull();
    // Simple shows the length itself.
    expect(hiddenSettings({ ...EMPTY_DRAFT, duration: "60" })).toBeNull();
  });
});

describe("keeping it", () => {
  it("copies each change, and takes an empty draft out of storage", () => {
    draft().set({ prompt: "rain" });
    draft().set({ lyrics: "Hi" });
    expect(kept()).toMatchObject({ prompt: "rain", lyrics: "Hi" });
    expect(draft().kept).toBe(true);
    draft().set({ prompt: "", lyrics: "" });
    expect(stored.size).toBe(0);
    expect(draft().kept).toBe(false);
  });

  it("does not say it is kept when the browser refuses", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    draft().hydrate();
    draft().set({ prompt: "rain" });
    expect(draft()).toMatchObject({ prompt: "rain", kept: false });
  });
});

/** What a reload does. */
function reload() {
  useCreateDraft.setState(useCreateDraft.getInitialState(), true);
  draft().hydrate();
}

/** What Undo offers now, as the page says it. */
function offer(): string | null {
  const step = nextStep(draft().past, draft());
  return step && stepText(step, draft());
}

const improve = (text: string, notice: string | null = null) => draft().replace({ prompt: text }, { more: true, notice });

describe("Undo", () => {
  const before = "  rain,\n  two spaces ";

  it("leads back to the person's own words from any number of rewrites, also after a reload", () => {
    draft().set({ prompt: before, lyrics: "Hi" });
    improve("v2");
    improve("v3", "Said by the server.");
    expect(draft().past).toMatchObject([{ fresh: true, notice: "Said by the server." }]);
    reload();
    improve("v4");
    draft().set({ lyrics: "Hi there" });
    draft().undo();
    expect(draft()).toMatchObject({ prompt: before, lyrics: "Hi there", past: [] });
    expect(kept().prompt).toBe(before);
  });

  it("takes back everything Enhance changed, and Improve before or after it", () => {
    const mine = { prompt: before, lyrics: "Hi", keyScale: "A minor" };
    const plan = { prompt: "plan", lyrics: "[verse]", bpm: "120", keyScale: "A minor", duration: "60" };
    for (const order of [[plan], [{ prompt: "better" }, plan], [plan, { prompt: "better" }]]) {
      useCreateDraft.setState(useCreateDraft.getInitialState(), true);
      draft().set(mine);
      for (const patch of order) draft().replace(patch, { more: true });
      draft().undo();
      expect(draft()).toMatchObject({ ...EMPTY_DRAFT, ...mine, past: [] });
    }
  });

  it("of Set back to Auto brings back the settings only, and leaves the length alone", () => {
    draft().set({ prompt: before });
    draft().replace({ prompt: "plan", bpm: "84", seed: "7", duration: "60" }, { more: true });
    draft().replace(NO_SETTINGS);
    expect(draft()).toMatchObject({ prompt: "plan", bpm: "", seed: "", duration: "60" });
    expect(offer()).toBe("the earlier BPM and seed");
    draft().undo();
    expect(draft()).toMatchObject({ prompt: "plan", bpm: "84", seed: "7", duration: "60" });
    draft().undo();
    expect(draft()).toMatchObject({ prompt: before, bpm: "", duration: "auto" });
  });

  it("brings a cleared page back after typing and a reload", () => {
    draft().set({ prompt: "rain", lyrics: "Hi", seed: "7", variations: 3 });
    const page = kept();
    draft().clear();
    draft().set({ prompt: "x" });
    reload();
    draft().undo();
    expect(kept()).toEqual(page);
    draft().redo();
    expect(draft()).toMatchObject({ prompt: "x", lyrics: "" });
  });

  it("ends at a forge, except for what changed while the forge was on its way", () => {
    draft().set({ prompt: "rain" });
    improve("v2");
    draft().undo();
    const sentWith = [...draft().past, ...draft().future].map((step) => step.id);
    draft().clear();
    draft().forged(sentWith);
    expect(offer()).toBe("\u201crain\u201d");
    draft().forged(draft().past.map((step) => step.id));
    expect(stored.size).toBe(0);
  });
});

describe("typed words", () => {
  const songA = { prompt: "SONG A", lyrics: "[verse]\nA" };
  const songB = { prompt: "SONG B by hand", lyrics: "[verse]\nB, line by line" };

  it.each([
    ["a reload", () => reload()],
    ["Start over", () => draft().clear()],
    ["Improve", () => improve("A, but fuller")],
    ["Enhance", () => draft().replace({ prompt: "plan", lyrics: "[verse]\nplan", bpm: "120" }, { more: true })],
    ["a preset", () => improve("lo-fi")],
    ["typing", () => draft().set({ prompt: "SONG A!" })],
  ])("written after Start over survive Undo and then %s", (_name, next) => {
    draft().set(songA);
    draft().clear();
    draft().set(songB);
    draft().undo();
    expect(draft()).toMatchObject(songA);
    next();
    reload();
    const seen: string[] = [];
    draft().redo();
    seen.push(draft().prompt + draft().lyrics);
    for (let i = 0; i < 5; i += 1) {
      draft().undo();
      seen.push(draft().prompt + draft().lyrics);
    }
    expect(seen).toContain(songB.prompt + songB.lyrics);
  });

  it("typed over a rewrite come back with one Undo after the next rewrite", () => {
    draft().set({ prompt: "my own words" });
    improve("v2");
    draft().set({ prompt: "v2, typed over" });
    improve("v3");
    draft().undo();
    expect(draft().prompt).toBe("v2, typed over");
    draft().undo();
    expect(draft().prompt).toBe("my own words");
  });
});

describe("random orders of every button, typing and reloads", () => {
  const BOXES = ["prompt", "lyrics", "styleTags"] as const;
  const ROUNDS = 3000;
  const STEPS = 14; // Fewer than MAX_STEPS, so nothing is dropped for age.

  /** Whole numbers below n (mulberry32). Math.imul keeps all 32 bits; the high ones are used. */
  function generator(seed: number) {
    let state = seed;
    return (n: number): number => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 16) % n;
    };
  }

  it.each([1, 2, 3, 4, 5])("never put typed words out of reach, seed %i", (seed) => {
    const below = generator(seed);
    const chosen: Record<string, number> = {};
    let undone = 0;
    let redone = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      stored.clear();
      useCreateDraft.setState(useCreateDraft.getInitialState(), true);
      const typed = new Set<string>();
      /** Typed text that was in a box when a button was pressed. */
      const owed = new Set<string>();
      const log: string[] = [];
      let n = 0;
      const machine = () => `machine ${++n}`;
      const inBoxes = () => BOXES.map((box) => draft()[box]);
      const check = (reachable: Iterable<string | undefined>, step: number | "the end") => {
        const have = new Set(reachable);
        for (const text of owed) {
          if (!have.has(text)) throw new Error(`seed ${seed}, round ${round}, step ${step}: "${text}" is out of reach after ${log.join(", ")}`);
        }
      };
      const press = (button: () => void) => () => {
        for (const text of inBoxes()) if (typed.has(text)) owed.add(text);
        button();
      };
      const type = (box: (typeof BOXES)[number]) => () => {
        // Typing over something is the person's own choice.
        owed.delete(draft()[box]);
        const text = `typed ${++n}`;
        typed.add(text);
        draft().set({ [box]: text });
      };
      const actions: Record<string, () => void> = {
        Improve: press(() => improve(machine())),
        Enhance: press(() => draft().replace({ prompt: machine(), lyrics: machine(), bpm: "90" }, { more: true })),
        "Write with": press(() =>
          draft().replace({ lyrics: machine(), keyScale: "A minor", ...(draft().styleTags ? {} : { styleTags: machine() }) }, { more: true }),
        ),
        preset: press(() => draft().replace({ prompt: `preset ${n % 3}` }, { more: true })),
        "Start over": press(() => draft().clear()),
        "Set back to Auto": press(() => draft().replace(NO_SETTINGS)),
        Undo: press(() => {
          if (nextStep(draft().past, draft())) undone += 1;
          draft().undo();
        }),
        Redo: press(() => {
          if (nextStep(draft().future, draft())) redone += 1;
          draft().redo();
        }),
        reload: press(reload),
        "type description": type("prompt"),
        "type lyrics": type("lyrics"),
        "type style": type("styleTags"),
      };
      const names = Object.keys(actions);
      for (const name of names) chosen[name] ??= 0;
      for (let step = 1; step <= STEPS; step += 1) {
        const name = names[below(names.length)]!;
        chosen[name]! += 1;
        log.push(name);
        actions[name]!();
        const held = [...draft().past, ...draft().future].flatMap(({ values }) => BOXES.map((box) => values[box]));
        check([...inBoxes(), ...held], step);
      }
      // In reach means that Redo and Undo do show it, also after a reload.
      reload();
      const shown = inBoxes();
      for (const go of [draft().redo, draft().undo]) {
        for (let i = 0; i < MAX_STEPS; i += 1) {
          go();
          shown.push(...inBoxes());
        }
      }
      check(shown, "the end");
    }
    // Without this the test could pass by hardly pressing anything, as it once did.
    expect(Object.keys(chosen)).toHaveLength(12);
    for (const [name, times] of Object.entries(chosen)) expect(times, `seed ${seed}: ${name}`).toBeGreaterThanOrEqual(50);
    expect(undone, `seed ${seed}: Undo that changed something`).toBeGreaterThanOrEqual(50);
    expect(redone, `seed ${seed}: Redo that changed something`).toBeGreaterThanOrEqual(50);
  });
});

describe("the cap on steps", () => {
  it("is 20, and the oldest step is the one dropped", () => {
    for (let i = 1; i <= 25; i += 1) {
      draft().set({ prompt: `song ${i}` });
      draft().clear();
    }
    const songs = (steps: Array<{ values: { prompt?: string } }>) => steps.map((step) => step.values.prompt);
    const newest = Array.from({ length: 20 }, (_, i) => `song ${i + 6}`);
    expect(MAX_STEPS).toBe(20);
    expect(songs(draft().past)).toEqual(newest);
    expect(songs(readSteps(stored.get(DRAFT_KEY)!))).toEqual(newest);
    // Undone steps count too: undoing and redoing drops none.
    for (let i = 0; i < 20; i += 1) draft().undo();
    expect(draft()).toMatchObject({ prompt: "song 6", past: [] });
    expect(draft().future).toHaveLength(20);
    // Storage with more than the page would write.
    const many = Array.from({ length: 50 }, (_, i) => ({ values: { prompt: `song ${i + 1}` } }));
    expect(songs(readSteps(JSON.stringify({ past: many })))).toEqual(Array.from({ length: 20 }, (_, i) => `song ${i + 31}`));
  });

  it("goes with a cap on the length of what a stored step puts on the page", () => {
    const huge = "x".repeat(1_800_000);
    const step = { values: { prompt: huge, lyrics: huge, styleTags: huge, bpm: huge, seed: huge }, fresh: true, notice: huge };
    stored.set(DRAFT_KEY, JSON.stringify({ past: [step], future: [step] }));
    reload();
    for (const { values, notice } of [...draft().past, ...draft().future]) {
      expect(Object.values(values).map((value) => String(value).length)).toEqual(Array(5).fill(50_000));
      expect(notice).toHaveLength(500);
    }
    draft().undo();
    expect(draft().lyrics).toHaveLength(50_000);
    expect(stepText(draft().future[1]!, draft()).length).toBeLessThan(200);
  });
});

describe("the offer to go back is still true", () => {
  it("names the text it brings back, however old the step is", () => {
    draft().set({ prompt: "last week's idea about a very long train ride", lyrics: "Hi" });
    improve("v2", "The local writer wrote this description instead.");
    expect(offer()).toBe("\u201clast week's idea about a very l…\u201d");
    draft().set({ prompt: "a new song", lyrics: "new words" });
    reload();
    expect(offer()).toBe("\u201clast week's idea about a very l…\u201d");
    // What the writer said was about a text that is gone.
    expect(nextStep(draft().past, draft())!.fresh).toBe(false);
    draft().undo();
    expect(draft()).toMatchObject({ prompt: "last week's idea about a very long train ride", lyrics: "new words" });
  });

  it("is not made when it would change nothing", () => {
    draft().set({ prompt: "rain" });
    improve("v2");
    draft().set({ prompt: "rain" });
    expect(offer()).toBeNull();
    draft().set({ prompt: "rain!" });
    expect(offer()).toBe("\u201crain\u201d");
  });

  it("leaves no Redo behind once a new song is typed", () => {
    draft().set({ prompt: "rain" });
    improve("v2");
    draft().undo();
    expect(stepText(draft().future[0]!, draft())).toBe("\u201cv2\u201d");
    draft().set({ prompt: "snow" });
    expect(draft()).toMatchObject({ future: [], past: [] });
  });

  it("says empty boxes and settings in words", () => {
    draft().replace({ prompt: "p", lyrics: "l", styleTags: "s", bpm: "90", keyScale: "A minor", duration: "60" });
    expect(offer()).toBe("an empty description, an empty lyrics box, an empty style box and the earlier length, BPM and key");
  });
});
