/**
 * lib/setup/recommend.ts — turn "what is this computer?" into "use these
 * models". Pure functions (client + server safe, unit-tested): the setup
 * screen scans the hardware (lib/setup/hardware.ts) and shows these answers,
 * and the person can always pick something else.
 *
 * Two different models are sized here:
 *
 * 1. The music engine's planning model. The rule is the ENGINE'S OWN table —
 *    engine/ACE-Step-1.5/acestep/gpu_config.py at the pinned v0.1.8
 *    (GPU_TIER_CONFIGS, get_gpu_tier). It is copied rather than re-invented
 *    so Wavesmith recommends exactly what the engine would pick for itself.
 *
 * 2. The local lyric-writing model (Ollama). Tags and download sizes are as
 *    listed on ollama.com on 2026-12-22. Which one fits is OUR rule of thumb,
 *    not a published figure — see writerBudgetGb().
 */

// ── 1. Music engine planning model ──────────────────────────────────────────

export const ENGINE_LM_MODELS = [
  { name: "acestep-5Hz-lm-0.6B", label: "Small", downloadGb: 1.4, note: "Fastest; simpler lyrics and song plans." },
  { name: "acestep-5Hz-lm-1.7B", label: "Standard", downloadGb: 3.4, note: "The balanced default — comes with the engine." },
  { name: "acestep-5Hz-lm-4B", label: "Large", downloadGb: 8.4, note: "Best song plans; needs the most memory." },
] as const;

export type EngineLmName = (typeof ENGINE_LM_MODELS)[number]["name"];

export interface EngineTier {
  tier: string;
  /** null = the engine runs without a planning model at this size. */
  recommendedLm: EngineLmName | null;
  availableLms: EngineLmName[];
}

/** Port of get_gpu_tier + GPU_TIER_CONFIGS (LM fields only). `gpuGb` is the
 *  memory the engine can use for models: VRAM on an NVIDIA card, or what
 *  Apple's graphics stack offers on Apple Silicon. */
export function engineTierFor(gpuGb: number): EngineTier {
  const small: EngineLmName = "acestep-5Hz-lm-0.6B";
  const standard: EngineLmName = "acestep-5Hz-lm-1.7B";
  const large: EngineLmName = "acestep-5Hz-lm-4B";
  if (gpuGb <= 4) return { tier: "tier1", recommendedLm: null, availableLms: [] };
  if (gpuGb <= 6) return { tier: "tier2", recommendedLm: null, availableLms: [] };
  if (gpuGb <= 8) return { tier: "tier3", recommendedLm: small, availableLms: [small] };
  if (gpuGb <= 12) return { tier: "tier4", recommendedLm: small, availableLms: [small] };
  // The engine treats 15.5 GB and up as a "16 GB class" card.
  if (gpuGb < 15.5) return { tier: "tier5", recommendedLm: standard, availableLms: [small, standard] };
  if (gpuGb < 20) return { tier: "tier6a", recommendedLm: standard, availableLms: [small, standard] };
  if (gpuGb <= 24) return { tier: "tier6b", recommendedLm: standard, availableLms: [small, standard, large] };
  return { tier: "unlimited", recommendedLm: large, availableLms: [small, standard, large] };
}

/** The engine's fallback estimate for Apple Silicon: graphics work can use
 *  about three quarters of the shared memory (gpu_config.py). */
export function appleUsableGb(systemMemoryGb: number): number {
  return systemMemoryGb * 0.75;
}

// ── 2. Local lyric-writing model ────────────────────────────────────────────

export interface WriterModelOption {
  /** Ollama tag. */
  tag: string;
  label: string;
  /** Download size in GB as listed by Ollama. */
  downloadGb: number;
  note: string;
}

/** Smallest first. */
export const WRITER_MODELS: readonly WriterModelOption[] = [
  {
    tag: "dolphin3:8b",
    label: "Dolphin 3 (8B)",
    downloadGb: 4.9,
    note: "Small and quick. Tuned to follow instructions without refusing — the most permissive writer here.",
  },
  {
    tag: "gemma4:12b-it-qat",
    label: "Gemma 4 (12B)",
    downloadGb: 7.2,
    note: "Noticeably better word-craft than the small model, still light enough to sit beside the music engine.",
  },
  {
    tag: "gemma4:26b-a4b-it-qat",
    label: "Gemma 4 (26B)",
    downloadGb: 16,
    note: "Richer, more varied lyrics. Needs a lot of free memory.",
  },
  {
    tag: "gemma4:31b",
    label: "Gemma 4 (31B)",
    downloadGb: 20,
    note: "The strongest writer here, for machines with memory to spare.",
  },
];

/** Memory we leave for the music engine (about 10 GB of weights once loaded,
 *  docs/ENGINE_NOTES.md §8) plus the system and the app. A rule of thumb. */
const RESERVED_GB = 16;
/** A model needs more memory than its download: working space on top of the
 *  weights. One fifth extra is our rule of thumb, not a published figure. */
const MEMORY_PER_DOWNLOAD_GB = 1.2;

/** How many GB of download a writing model may be on this machine. */
export function writerBudgetGb(memoryGb: number): number {
  return Math.max(0, (memoryGb - RESERVED_GB) / MEMORY_PER_DOWNLOAD_GB);
}

export interface WriterRecommendation {
  model: WriterModelOption;
  /** False when even the smallest model is a squeeze beside the engine. */
  comfortable: boolean;
  reason: string;
}

/** `memoryGb`: shared memory on Apple Silicon and CPU-only machines; VRAM on
 *  a machine with an NVIDIA card (where the writer shares the card). */
export function recommendWriterModel(memoryGb: number): WriterRecommendation {
  const budget = writerBudgetGb(memoryGb);
  const fitting = WRITER_MODELS.filter((m) => m.downloadGb <= budget);
  const rounded = Math.round(memoryGb);
  if (fitting.length === 0) {
    return {
      model: WRITER_MODELS[0]!,
      comfortable: false,
      reason: `With ${rounded} GB of memory there is little room beside the music engine. The smallest writer will work, but close other apps while it runs — or use a Grok subscription or API key instead.`,
    };
  }
  const model = fitting.at(-1)!;
  return {
    model,
    comfortable: true,
    reason: `With ${rounded} GB of memory, this is the largest writer that still leaves room for the music engine.`,
  };
}

/**
 * Read `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`:
 * one "name, MiB" line per card. The engine uses one card, so the first counts.
 * Not exercised on real NVIDIA hardware (docs/LINUX_CUDA.md).
 */
export function parseNvidiaSmi(out: string): { name: string; usableGb: number } | null {
  const first = out.split("\n").find((l) => l.trim());
  if (!first) return null;
  const cut = first.lastIndexOf(",");
  if (cut < 1) return null;
  const name = first.slice(0, cut).trim();
  const usableGb = Number(first.slice(cut + 1).trim()) / 1024;
  return name && Number.isFinite(usableGb) && usableGb > 0 ? { name, usableGb } : null;
}

/** What the engine itself reports about this computer (acestep.gpu_config). */
export interface EngineSelfReport {
  usableGb: number;
  tier: EngineTier;
}

/**
 * Read the one JSON line printed by the engine's own hardware check
 * (lib/setup/hardware.ts runs it). Model names the app does not know are
 * dropped rather than trusted; anything unreadable gives null and the caller
 * falls back to the estimate above.
 */
export function parseEngineSelfReport(stdout: string): EngineSelfReport | null {
  const line = stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{"))
    .at(-1);
  if (!line) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const known = (v: unknown): v is EngineLmName =>
    typeof v === "string" && ENGINE_LM_MODELS.some((m) => m.name === v);
  if (typeof r.tier !== "string" || typeof r.gpuMemoryGb !== "number" || !Number.isFinite(r.gpuMemoryGb)) return null;
  return {
    usableGb: r.gpuMemoryGb,
    tier: {
      tier: r.tier,
      recommendedLm: known(r.recommendedLm) ? r.recommendedLm : null,
      availableLms: Array.isArray(r.availableLms) ? r.availableLms.filter(known) : [],
    },
  };
}
