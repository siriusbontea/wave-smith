/**
 * From hardware to a suggested model: the copy of the engine's table, the
 * reading of the engine's own answer, and our rule of thumb for the writer.
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planningLoad } from "@/lib/engine/planning-model";
import { env } from "@/lib/env";
import { foldPullLine } from "@/lib/setup/ollama";
import { setupCommand } from "@/lib/setup/setup-command";
import {
  advisePlanning,
  adviseWriter,
  appleUsableGb,
  decidePlanningLoad,
  describeInUse,
  downloadRefusal,
  engineTierFor,
  largerThanSuggested,
  parseEngineSelfReport,
  parseNvidiaSmi,
  PLANNING_MODELS,
  reservedBytes,
  WRITER_MODELS,
  writerBudgetBytes,
} from "@/lib/setup/recommend";

const SMALL = "acestep-5Hz-lm-0.6B";
const STANDARD = "acestep-5Hz-lm-1.7B";
const LARGE = "acestep-5Hz-lm-4B";
/** Printed by the engine's own check on the 32 GB development Mac, 2026-12-24. */
const THIS_MAC = `{"tier": "unlimited", "usableGb": 24.960006713867188, "recommended": "${LARGE}", "available": ["${SMALL}", "${STANDARD}", "${LARGE}"]}`;

describe("the copy of the engine's table (gpu_config.py, v0.1.8)", () => {
  it.each([
    [0, "tier1", null],
    [4, "tier1", null],
    [6, "tier2", null],
    [6.1, "tier3", SMALL],
    [8, "tier3", SMALL],
    [12, "tier4", SMALL],
    [15.4, "tier5", STANDARD],
    [15.5, "tier6a", STANDARD],
    [19.9, "tier6a", STANDARD],
    [20, "tier6b", STANDARD],
    [24, "tier6b", STANDARD],
    [24.1, "unlimited", LARGE],
  ])("%f GB is %s and suggests %s", (gb, tier, recommended) => {
    const result = engineTierFor(gb);
    expect(result.tier).toBe(tier);
    expect(result.recommended).toBe(recommended);
    expect(result.available.length === 0).toBe(recommended === null);
  });

  it("lists Large from 20 GB up, and treats a broken number as no memory", () => {
    expect(engineTierFor(19.9).available).not.toContain(LARGE);
    expect(engineTierFor(20).available).toContain(LARGE);
    expect(engineTierFor(NaN).tier).toBe("tier1");
  });
});

describe("the engine's own answer", () => {
  it("is found after its log lines, and beats the estimate", () => {
    const own = parseEngineSelfReport(`INFO macOS MPS detected\n${THIS_MAC}\n`);
    expect(own?.usableGb).toBeCloseTo(24.96);
    const input = { gpu: "apple" as const, estimatedGb: appleUsableGb(32), memoryGb: 32 };
    const asked = advisePlanning({ ...input, own });
    expect(asked).toMatchObject({ source: "engine", recommended: LARGE, tier: "unlimited" });
    expect(asked.reason).toContain("The music engine checked this computer. It can use 25.0 GB");
    const guessed = advisePlanning({ ...input, own: null });
    expect(guessed).toMatchObject({ source: "estimate", recommended: STANDARD, tier: "tier6b" });
    expect(guessed.reason).not.toContain("checked");
  });

  it("drops model names the app does not know", () => {
    expect(
      parseEngineSelfReport(`{"tier":"tier5","usableGb":14,"recommended":"../../x","available":["${SMALL}","x; rm -rf /",3]}`),
    ).toEqual({ tier: "tier5", usableGb: 14, recommended: null, available: [SMALL] });
  });

  it.each(["", "{not json", "[1]", '{"tier":3}', '{"tier":"t","usableGb":"9","available":[]}', '{"tier":"t","usableGb":-1,"available":[]}', '{"tier":"t","usableGb":1}'])(
    "is nothing when unreadable: %s",
    (text) => expect(parseEngineSelfReport(text)).toBeNull(),
  );

  it("warns about a model it does not list, but never about Small, and an estimate does not warn", () => {
    const base = { gpu: "apple" as const, estimatedGb: 6, memoryGb: 8 };
    const own = { tier: "tier4", usableGb: 10, recommended: SMALL, available: [SMALL] } as const;
    const asked = advisePlanning({ ...base, own: { ...own, available: [...own.available] } });
    expect(downloadRefusal(LARGE, asked)).toContain("too little memory for Large (4B)");
    expect(([SMALL, STANDARD, LARGE] as const).map((m) => largerThanSuggested(m, asked))).toEqual([false, true, true]);
    const none = advisePlanning({ ...base, own: { tier: "tier1", usableGb: 3, recommended: null, available: [] } });
    expect(none.recommended).toBe(SMALL);
    expect(none.reason).toContain("suggests no planning model at all");
    expect(none.noneSuggested).toBe(true);
    expect(largerThanSuggested(SMALL, none)).toBe(false);
    const guessed = advisePlanning({ ...base, own: null });
    expect(largerThanSuggested(LARGE, guessed)).toBe(false);
    expect(guessed.noneSuggested).toBe(true);
    expect(advisePlanning({ ...base, estimatedGb: 12, own: null }).noneSuggested).toBe(false);
  });
});

describe("which planning model is loaded: a name that is not whole is never sent", () => {
  const load = (choice: typeof SMALL | typeof LARGE | null, whole: string[], standardThere = true, fallback = STANDARD) =>
    decidePlanningLoad({ choice, fallback, whole: (name) => whole.includes(name), standardThere, command: "cd ~/Wavesmith && ./scripts/install.sh" });
  it("takes the choice, then the default, then any whole one, and says so", () => {
    expect(load(null, [SMALL, STANDARD])).toEqual({ model: STANDARD, note: null, stop: null });
    expect(load(SMALL, [SMALL, STANDARD])).toEqual({ model: SMALL, note: null, stop: null });
    expect(load(LARGE, [SMALL, STANDARD])).toMatchObject({ model: STANDARD, note: "The files of Large (4B) are missing or cut short, so Standard (1.7B) is used instead." });
    expect(load(null, [SMALL])).toMatchObject({ model: SMALL, note: "The files of Standard (1.7B) are missing or cut short, so Small (0.6B) is used instead." });
    expect(load(null, ["my-own"], true, "my-own").model).toBe("my-own");
  });
  it("stops when none is whole, or when the engine would fetch Standard whatever is named", () => {
    expect(load(null, [])).toMatchObject({ model: null, stop: expect.stringContaining("No planning model is whole on this computer.") as string });
    expect(load(SMALL, [SMALL], false)).toMatchObject({ model: null, stop: expect.stringContaining("Standard (1.7B) is not on this computer.") as string });
  });
});

describe("an engine installed elsewhere", () => {
  // What the pinned engine's own routes answered on 2026-12-24, no model loaded
  // for the first and Standard loaded for the second.
  type Answers = Record<string, unknown>;
  const real = JSON.parse(fs.readFileSync("tests/fixtures/engine-model-lists.json", "utf8")) as Record<string, Answers>;

  it.each(["nothingLoaded", "standardLoaded"])("elsewhere, %s: its own list of planning models is read", async (name) => {
    const answers = real[name]!;
    const asked: string[] = [];
    const server = http.createServer((req, res) => {
      asked.push(req.url ?? "");
      const body = answers[req.url ?? ""];
      res.writeHead(body ? 200 : 404, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body ?? { detail: "Not Found" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const before = { dir: env.ENGINE_DIR, url: env.ENGINE_URL };
    // The engine folder is there and holds no models, so the engine is asked.
    env.ENGINE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ws-no-models-"));
    env.ENGINE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect(await planningLoad()).toEqual({ model: STANDARD, note: null, stop: null, fromEngine: true });
      expect(asked).toEqual(["/v1/model_inventory"]);
      // The address that looks right has no planning models in it.
      expect(answers["/v1/models"]).toMatchObject({ object: "list" });
      expect(JSON.stringify(answers["/v1/models"])).not.toContain("acestep-5Hz-lm");
    } finally {
      fs.rmSync(env.ENGINE_DIR, { recursive: true, force: true });
      Object.assign(env, { ENGINE_DIR: before.dir, ENGINE_URL: before.url });
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("the message says how to get Standard", () => {
  it("how to get it: the command is the last thing said, for a missing and for a damaged model", () => {
    const command = "cd ~/Wavesmith && ./scripts/install.sh";
    for (const standardThere of [true, false]) {
      const { stop } = decidePlanningLoad({ choice: null, fallback: STANDARD, whole: () => false, standardThere, command });
      expect(stop).toContain("open Terminal and type wavesmith stop. ");
      expect(stop).toContain("hen paste this line and press Return: ");
      expect(stop!.endsWith(command)).toBe(true);
    }
  });

  it("how to get it: the command is the installer of this copy, and it exists", () => {
    expect(setupCommand("/Users/x/Wavesmith", "/Users/x")).toBe("cd ~/Wavesmith && ./scripts/install.sh");
    expect(setupCommand("/Users/x/My Music/it's", "/Users/x")).toBe("cd ~/'My Music/it'\\''s' && ./scripts/install.sh");
    expect(setupCommand("/Volumes/Big Disk/w", "/Users/x")).toBe("cd '/Volumes/Big Disk/w' && ./scripts/install.sh");
    expect(fs.statSync("scripts/install.sh").mode & 0o111).not.toBe(0);
    expect(fs.readFileSync("scripts/install.sh", "utf8")).toContain('"$DEST/scripts/setup.sh"\n');
    expect(fs.readFileSync("README.md", "utf8")).toContain("\n./scripts/setup.sh\n");
    expect(fs.statSync("scripts/setup.sh").mode & 0o111).not.toBe(0);
    // That step fetches the bundle when Standard's weight file is missing.
    expect(fs.readFileSync("scripts/setup.sh", "utf8")).toContain('"acestep-5Hz-lm-1.7B/model.safetensors"');
  });
});

describe("what is in use, in words", () => {
  const cold = { state: "starting" as const, llmInitialized: false, loadedModel: "acestep-v15-turbo", loadedLmModel: null };
  it.each([
    ["loaded", true, { ...cold, state: "ready" as const, llmInitialized: true, loadedLmModel: LARGE }, "Large (4B) is loaded now."],
    ["running, nothing loaded", true, cold, "The music engine is running. It loads its models for the first song."],
    ["not up yet", true, { ...cold, loadedModel: null, booting: true }, "The music engine is still starting. It loads its models for the first song."],
    ["busy", true, { ...cold, loadedModel: null }, "The music engine is busy and did not say which model is loaded."],
    ["installed, not running", true, { ...cold, state: "offline" as const, loadedModel: null }, "The music engine is not running, so no model is loaded."],
    ["absent", false, { ...cold, state: "offline" as const, loadedModel: null }, "The music engine is not installed, so no model is loaded."],
    ["planner failed", true, { ...cold, state: "ready" as const }, "The music engine is running, but no planning model is loaded."],
  ])("%s", (_name, installed, health, text) => expect(describeInUse(installed, health)).toBe(text));
});

describe("what Wavesmith suggests", () => {
  const advise = (memoryGb: number) => advisePlanning({ own: null, gpu: "apple", estimatedGb: appleUsableGb(memoryGb), memoryGb });
  it("a model is not suggested until a song was finished with it", () => {
    const own = parseEngineSelfReport(THIS_MAC);
    const asked = advisePlanning({ own, gpu: "apple", estimatedGb: 24, memoryGb: 32 });
    expect(asked).toMatchObject({ recommended: LARGE, suggested: STANDARD });
    expect(asked.reason).toContain("Wavesmith has not finished a song with Large (4B) yet, so it suggests Standard (1.7B).");
    const tried = PLANNING_MODELS.filter((m) => m.untried === null).map((m) => m.name);
    for (const gb of [8, 16, 18, 24, 32, 36, 48, 64, 128]) {
      const { suggested } = advise(gb);
      if (suggested !== null) expect(tried).toContain(suggested);
    }
  });
  it("16, 32 and 64 GB", () => {
    expect([16, 32, 64].map((gb) => advise(gb).suggested)).toEqual([null, STANDARD, STANDARD]);
    expect(advise(16).reason).toContain("Wavesmith has not finished a song with Small (0.6B) yet, so it suggests none itself.");
    expect(advise(4)).toMatchObject({ noneSuggested: true, suggested: null });
  });
});

describe("nvidia-smi (sample text only, never a real card)", () => {
  it("reads the first card", () => {
    expect(parseNvidiaSmi("\nNVIDIA GeForce RTX 4090, 24564\nNVIDIA GeForce RTX 3060, 12288\n")).toEqual({
      name: "NVIDIA GeForce RTX 4090",
      usableGb: 24564 / 1024,
    });
  });
  it.each(["", "NVIDIA-SMI has failed because it couldn't communicate with the driver.", "Some Card, [N/A]", "Some Card,", ", 100", "Card, -5"])(
    "finds no card in: %s",
    (text) => expect(parseNvidiaSmi(text)).toBeNull(),
  );
});

describe("the writing model", () => {
  const GB = 1024 ** 3;
  it("fits beside the measured engine, never beyond the rule, and calls the rule a rule of thumb", () => {
    const pick = (gb: number) => adviseWriter(gb, [STANDARD]);
    expect([16, 24, 32, 36, 46].map((gb) => pick(gb).fits)).toEqual([false, false, false, false, false]);
    expect([48, 50, 64, 128].map((gb) => pick(gb).model.tag)).toEqual([
      "dolphin3:8b",
      "gemma4:12b-it-qat",
      "gemma4:31b",
      "gemma4:31b",
    ]);
    expect(pick(60).model.tag).toBe("gemma4:26b-a4b-it-qat");
    for (const gb of [8, 16, 24, 32, 36, 48, 64, 128]) {
      for (const beside of [SMALL, STANDARD, LARGE]) {
        const advice = adviseWriter(gb, [beside]);
        if (!advice.fits) {
          // What was tried, not a reserve larger than the computer.
          expect(advice.reason).toContain("An 8B model (Granite 3.3) wrote lyrics in 24 seconds on a Mac with 32 GB.");
          expect(advice.reason).toContain("may be slow while a model writes");
          expect(advice.reason).not.toContain("sets aside");
          continue;
        }
        expect(advice.model.downloadBytes).toBeLessThanOrEqual(writerBudgetBytes(gb, beside));
        expect(reservedBytes(beside)).toBeLessThan(gb * GB);
        expect(advice.reason).toContain("A rule of thumb:");
        expect(advice.reason).toContain("measured on one Mac");
      }
    }
  });
  it("keeps room for the largest planning model in use or suggested", () => {
    expect([SMALL, STANDARD, LARGE].map((m) => Math.round((reservedBytes(m) / GB) * 10) / 10)).toEqual([41, 41, 46.2]);
    expect(adviseWriter(66, [STANDARD, null]).model.tag).toBe("gemma4:31b");
    const both = adviseWriter(66, [STANDARD, LARGE]);
    expect(both.model.tag).toBe("gemma4:26b-a4b-it-qat");
    expect(both.reason).toContain("sets aside 46.2 GB");
    expect(both.reason).toContain("at its peak with Large (4B): 37 GB measured on one Mac with Standard (1.7B), and the rest estimated");
    expect(adviseWriter(48, [LARGE]).fits).toBe(false);
  });
  it("on a small machine names the smallest and says it does not fit well", () => {
    expect(adviseWriter(32, [STANDARD])).toMatchObject({ fits: false, model: { tag: WRITER_MODELS[0].tag } });
    expect(adviseWriter(16, [STANDARD]).reason).toContain("16 GB is less than both need at once");
  });
});

describe("foldPullLine", () => {
  it("adds up the files of one model and does not trust the numbers", () => {
    const layers = new Map<string, { total: number; completed: number }>();
    expect(foldPullLine(layers, {})).toEqual({ completedBytes: 0, totalBytes: 0 });
    foldPullLine(layers, { digest: "a", total: 1000, completed: 250 });
    expect(foldPullLine(layers, { digest: "b", total: 500 })).toEqual({ completedBytes: 250, totalBytes: 1500 });
    expect(foldPullLine(layers, { digest: "a", total: 1000, completed: 9999 })).toEqual({ completedBytes: 1000, totalBytes: 1500 });
    for (let i = 0; i < 1000; i++) foldPullLine(layers, { digest: `x${i}`, total: 1 });
    expect(layers.size).toBeLessThanOrEqual(200);
  });
});

it("lists the models smallest first", () => {
  const sizes = PLANNING_MODELS.map((m) => m.downloadBytes);
  expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
});
