/**
 * Setup recommendations: the engine's own tier table (copied from the pinned
 * ACE-Step release) and our memory rule for the local writing model.
 */
import { describe, expect, it } from "vitest";
import { foldPullLine } from "@/lib/setup/downloads";
import {
  appleUsableGb,
  engineTierFor,
  parseEngineSelfReport,
  parseNvidiaSmi,
  recommendWriterModel,
  writerBudgetGb,
  WRITER_MODELS,
} from "@/lib/setup/recommend";

describe("engineTierFor (ACE-Step gpu_config.py)", () => {
  it.each([
    [0, "tier1", null],
    [4, "tier1", null],
    [6, "tier2", null],
    [8, "tier3", "acestep-5Hz-lm-0.6B"],
    [12, "tier4", "acestep-5Hz-lm-0.6B"],
    [15.4, "tier5", "acestep-5Hz-lm-1.7B"],
    [15.7, "tier6a", "acestep-5Hz-lm-1.7B"],
    [19.9, "tier6a", "acestep-5Hz-lm-1.7B"],
    [24, "tier6b", "acestep-5Hz-lm-1.7B"],
    [24.1, "unlimited", "acestep-5Hz-lm-4B"],
    [48, "unlimited", "acestep-5Hz-lm-4B"],
  ])("%f GB → %s, recommends %s", (gb, tier, lm) => {
    const result = engineTierFor(gb);
    expect(result.tier).toBe(tier);
    expect(result.recommendedLm).toBe(lm);
    if (lm) expect(result.availableLms).toContain(lm);
  });

  it("offers the large planning model only from 20 GB up", () => {
    expect(engineTierFor(16).availableLms).not.toContain("acestep-5Hz-lm-4B");
    expect(engineTierFor(22).availableLms).toContain("acestep-5Hz-lm-4B");
  });

  it("a 32 GB Apple Silicon machine lands in the 20–24 GB tier", () => {
    expect(appleUsableGb(32)).toBe(24);
    expect(engineTierFor(appleUsableGb(32)).tier).toBe("tier6b");
  });
});

describe("recommendWriterModel", () => {
  it("picks larger models as memory grows", () => {
    const pick = (gb: number) => recommendWriterModel(gb).model.tag;
    expect(pick(24)).toBe("dolphin3:8b");
    expect(pick(32)).toBe("gemma4:12b-it-qat");
    expect(pick(36)).toBe("gemma4:26b-a4b-it-qat");
    expect(pick(48)).toBe("gemma4:31b");
    expect(pick(128)).toBe("gemma4:31b");
  });

  it("still names the smallest model on a small machine, and says it is a squeeze", () => {
    const rec = recommendWriterModel(16);
    expect(rec.model.tag).toBe(WRITER_MODELS[0]!.tag);
    expect(rec.comfortable).toBe(false);
    expect(rec.reason).toMatch(/Grok subscription or API key/);
  });

  it("never recommends a model larger than the budget", () => {
    for (const gb of [8, 16, 18, 24, 32, 36, 48, 64, 96, 128]) {
      const rec = recommendWriterModel(gb);
      if (rec.comfortable) expect(rec.model.downloadGb).toBeLessThanOrEqual(writerBudgetGb(gb));
    }
  });
});

describe("foldPullLine (Ollama pull progress)", () => {
  it("adds up the files of one model as they arrive", () => {
    const layers = new Map<string, { total: number; completed: number }>();
    expect(foldPullLine(layers, { status: "pulling manifest" })).toEqual({ completedBytes: 0, totalBytes: 0 });
    foldPullLine(layers, { status: "pulling a", digest: "sha256:a", total: 1000, completed: 250 });
    expect(foldPullLine(layers, { status: "pulling b", digest: "sha256:b", total: 500 })).toEqual({
      completedBytes: 250,
      totalBytes: 1500,
    });
    expect(
      foldPullLine(layers, { status: "pulling a", digest: "sha256:a", total: 1000, completed: 1000 }),
    ).toEqual({ completedBytes: 1000, totalBytes: 1500 });
  });
});

describe("parseNvidiaSmi", () => {
  // Sample lines in the layout the query flags ask for; not captured from a real card.
  it("reads the first card's name and memory", () => {
    expect(parseNvidiaSmi("NVIDIA GeForce RTX 4090, 24564\nNVIDIA GeForce RTX 3060, 12288\n")).toEqual({
      name: "NVIDIA GeForce RTX 4090",
      usableGb: 24564 / 1024,
    });
  });
  it("gives nothing for empty or unreadable output", () => {
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.")).toBeNull();
    expect(parseNvidiaSmi("Some Card, [N/A]")).toBeNull();
  });
});

describe("parseEngineSelfReport", () => {
  // The line the engine's own check printed on the 32 GB development Mac.
  const line =
    '{"tier": "unlimited", "gpuMemoryGb": 24.960006713867188, "recommendedLm": "acestep-5Hz-lm-4B", "availableLms": ["acestep-5Hz-lm-0.6B", "acestep-5Hz-lm-1.7B", "acestep-5Hz-lm-4B"]}';

  it("reads the engine's answer, ignoring log lines around it", () => {
    expect(parseEngineSelfReport(`some warning\n${line}\n`)).toEqual({
      usableGb: 24.960006713867188,
      tier: {
        tier: "unlimited",
        recommendedLm: "acestep-5Hz-lm-4B",
        availableLms: ["acestep-5Hz-lm-0.6B", "acestep-5Hz-lm-1.7B", "acestep-5Hz-lm-4B"],
      },
    });
  });
  it("drops model names the app does not know", () => {
    const odd = '{"tier": "tier5", "gpuMemoryGb": 14, "recommendedLm": "acestep-5Hz-lm-9B", "availableLms": ["acestep-5Hz-lm-0.6B", "x"]}';
    expect(parseEngineSelfReport(odd)?.tier).toEqual({
      tier: "tier5",
      recommendedLm: null,
      availableLms: ["acestep-5Hz-lm-0.6B"],
    });
  });
  it("gives nothing for unreadable output", () => {
    expect(parseEngineSelfReport("")).toBeNull();
    expect(parseEngineSelfReport("{not json")).toBeNull();
    expect(parseEngineSelfReport('{"tier": 3}')).toBeNull();
  });
});
