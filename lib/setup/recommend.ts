/**
 * lib/setup/recommend.ts — from "what is this computer?" to "use this model".
 * Pure functions and plain data, shared by the server and the Settings page.
 *
 * 1. The planning model of the music engine. The engine's own check decides
 *    (lib/setup/hardware.ts runs it). Until there is an engine, a copy of its
 *    table gives an estimate: acestep/gpu_config.py at the pinned v0.1.8.
 *    Wavesmith repeats that suggestion only for a model it has finished a song with.
 * 2. The optional writing model in Ollama. Which one fits is our own rule of
 *    thumb, from the engine's memory measured on one Mac: see reservedBytes().
 *
 * Sizes and their sources: docs/ENGINE_NOTES.md §2a, docs/DECISIONS.md.
 */
// A relative path: scripts/guide-shots.mjs runs this file in plain Node, which does not know "@/".
import { ENGINE_PEAK_GB, ENGINE_REST_GB, GB, TESTED_MAC_GB } from "./room-limits.ts";

// ── 1. Planning model ───────────────────────────────────────────────────────

export const PLANNING_MODELS = [
  {
    name: "acestep-5Hz-lm-0.6B",
    label: "Small (0.6B)",
    downloadBytes: 1_372_702_240,
    /** lm_memory_gb in gpu_config.py. */
    memoryGb: 3,
    note: "The fastest. Knows the least about unusual styles.",
    /** The engine's downloader can fetch it alone. */
    separate: true,
    /** Shown on the page, and keeps the model from being suggested. The only place that
     *  says it: put null here once a song was finished with the model. */
    untried: "Enhance worked with this model, but Wavesmith has not finished a song with it yet.",
  },
  {
    name: "acestep-5Hz-lm-1.7B",
    label: "Standard (1.7B)",
    downloadBytes: 3_755_412_617,
    memoryGb: 8,
    note: "The middle one. Comes with setup.",
    separate: false,
    untried: null,
  },
  {
    name: "acestep-5Hz-lm-4B",
    label: "Large (4B)",
    downloadBytes: 8_426_085_346,
    memoryGb: 12,
    note: "Knows the most, and is the slowest.",
    separate: true,
    untried:
      "Wavesmith has not finished a song with this model yet. On a Mac with 32 GB and other programs open it loaded, and then there was not enough room. Standard is the safer choice on such a computer.",
  },
] as const;

export type PlanningModelName = (typeof PLANNING_MODELS)[number]["name"];
export const PLANNING_MODEL_NAMES = PLANNING_MODELS.map((m) => m.name) as [PlanningModelName, ...PlanningModelName[]];

const [SMALL, STANDARD, LARGE] = PLANNING_MODELS.map((m) => m.name) as [
  PlanningModelName,
  PlanningModelName,
  PlanningModelName,
];

export function isPlanningModel(value: unknown): value is PlanningModelName {
  return PLANNING_MODELS.some((m) => m.name === value);
}

/** False while its `untried` line is there. */
function finishedASong(name: PlanningModelName): boolean {
  return PLANNING_MODELS.find((m) => m.name === name)?.untried === null;
}

/** The app's name for a model, or the engine's own name for one it does not know. */
export function planningLabel(name: string): string {
  return PLANNING_MODELS.find((m) => m.name === name)?.label ?? name;
}

/** How to get Standard back. `command` is setupCommand(); it comes last, so that it can be copied. */
export function howToGetStandard(command: string): string {
  return `To get it, open Terminal and type wavesmith stop. Then paste this line and press Return: ${command}`;
}

/** The installer runs setup.sh, which sees any weight file as done, so the folder has to go first. */
export function howToRepairStandard(command: string): string {
  return `To repair ${planningLabel(STANDARD)}, open Terminal and type wavesmith stop. Delete the folder checkpoints/${STANDARD} inside the music engine's folder. Then paste this line and press Return: ${command}`;
}

export interface EngineTier {
  tier: string;
  /** null: the engine suggests running without a planning model. */
  recommended: PlanningModelName | null;
  available: PlanningModelName[];
}

/** Copy of get_gpu_tier and the planning fields of GPU_TIER_CONFIGS. */
export function engineTierFor(usableGb: number): EngineTier {
  if (!(usableGb > 4)) return { tier: "tier1", recommended: null, available: [] };
  if (usableGb <= 6) return { tier: "tier2", recommended: null, available: [] };
  if (usableGb <= 8) return { tier: "tier3", recommended: SMALL, available: [SMALL] };
  if (usableGb <= 12) return { tier: "tier4", recommended: SMALL, available: [SMALL] };
  // The engine counts 15.5 GB and up as a 16 GB card.
  if (usableGb < 15.5) return { tier: "tier5", recommended: STANDARD, available: [SMALL, STANDARD] };
  if (usableGb < 20) return { tier: "tier6a", recommended: STANDARD, available: [SMALL, STANDARD] };
  if (usableGb <= 24) return { tier: "tier6b", recommended: STANDARD, available: [SMALL, STANDARD, LARGE] };
  return { tier: "unlimited", recommended: LARGE, available: [SMALL, STANDARD, LARGE] };
}

/** The engine's own fallback for Apple Silicon: three quarters of the shared memory. */
export function appleUsableGb(memoryGb: number): number {
  return memoryGb * 0.75;
}

export interface EngineSelfReport extends EngineTier {
  usableGb: number;
}

/**
 * The JSON line printed by the engine's check. Its log lines come before it.
 * A model name the app does not know is dropped; anything unreadable is null,
 * and the caller shows an estimate.
 */
export function parseEngineSelfReport(stdout: string): EngineSelfReport | null {
  const line = stdout
    .split("\n")
    .map((l) => l.trim())
    .findLast((l) => l.startsWith("{"));
  if (!line) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { tier, usableGb, recommended, available } = raw as Record<string, unknown>;
  if (typeof tier !== "string" || !/^\w{1,20}$/.test(tier)) return null;
  if (typeof usableGb !== "number" || !Number.isFinite(usableGb) || usableGb < 0) return null;
  if (!Array.isArray(available)) return null;
  return {
    tier,
    usableGb,
    recommended: isPlanningModel(recommended) ? recommended : null,
    available: available.filter(isPlanningModel),
  };
}

/** `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`: one
 *  "name, MiB" line per card. The engine uses the first. Never run on a real card. */
export function parseNvidiaSmi(out: string): { name: string; usableGb: number } | null {
  const first = out.split("\n").find((l) => l.trim());
  const cut = first?.lastIndexOf(",") ?? -1;
  if (!first || cut < 1) return null;
  const name = first.slice(0, cut).trim().slice(0, 100);
  const usableGb = Number(first.slice(cut + 1).trim() || NaN) / 1024;
  return name && Number.isFinite(usableGb) && usableGb > 0 ? { name, usableGb } : null;
}

export type GpuKind = "apple" | "nvidia" | "none";

export interface PlanningAdvice {
  /** The engine looked at this computer itself, or we only estimated. */
  source: "engine" | "estimate";
  tier: string;
  usableGb: number;
  /** The engine's opinion. Small when it suggests none: the lightest there is. */
  recommended: PlanningModelName;
  /** What Wavesmith suggests: the same, or the largest one below it, but only a model
   *  it has finished a song with. null: there is none for this computer. */
  suggested: PlanningModelName | null;
  noneSuggested: boolean;
  available: PlanningModelName[];
  reason: string;
}

export function advisePlanning(input: {
  own: EngineSelfReport | null;
  gpu: GpuKind;
  /** Memory for models without asking the engine. */
  estimatedGb: number;
  memoryGb: number;
}): PlanningAdvice {
  const { own, gpu, estimatedGb, memoryGb } = input;
  const usableGb = own?.usableGb ?? estimatedGb;
  const { tier, recommended, available } = own ?? engineTierFor(estimatedGb);
  const gb = usableGb.toFixed(1);
  const pick = recommended
    ? `suggests ${planningLabel(recommended)}`
    : `suggests no planning model at all. ${planningLabel(SMALL)} is the lightest there is`;
  let reason: string;
  if (own) {
    reason = `The music engine checked this computer. It can use ${gb} GB for its models, and for that it ${pick}.`;
  } else if (gpu === "apple") {
    reason = `Models can usually use about three quarters of this computer's ${Math.round(memoryGb)} GB of memory. For ${gb} GB the engine's own table ${pick}.`;
  } else if (gpu === "nvidia") {
    reason = `The graphics card has ${gb} GB of memory. For that the engine's own table ${pick}.`;
  } else {
    reason = `Wavesmith found no Apple Silicon chip and no NVIDIA card. Without one the engine's own table ${pick}.`;
  }
  const suggested = recommended && ([recommended, ...available.toReversed()].find(finishedASong) ?? null);
  if (recommended && suggested !== recommended) {
    reason += ` Wavesmith has not finished a song with ${planningLabel(recommended)} yet, so it ${suggested ? `suggests ${planningLabel(suggested)}` : "suggests none itself"}.`;
  }
  return { source: own ? "engine" : "estimate", tier, usableGb, recommended: recommended ?? SMALL, suggested, noneSuggested: recommended === null, available, reason };
}

/** The engine's own answer does not list this model. An estimate says nothing
 *  here, and Small is the way out, so neither is ever "too large". */
export function largerThanSuggested(name: PlanningModelName, advice: PlanningAdvice): boolean {
  return advice.source === "engine" && name !== SMALL && !advice.available.includes(name);
}

/** A warning, never a lock: a model that is on the disk can always be chosen. */
export const LARGER_WARNING = `larger than the engine suggests for this computer. It may be slow, or the engine may fail to load it. If that happens, choose ${planningLabel(SMALL)}.`;

/** Why this model is not offered for download, or null. */
export function downloadRefusal(name: PlanningModelName, advice: PlanningAdvice): string | null {
  return largerThanSuggested(name, advice)
    ? `Not offered for download: the music engine says this computer has too little memory for ${planningLabel(name)}.`
    : null;
}

/** What the engine is asked to load. */
export interface PlanningLoad {
  /** null: nothing may be sent, see `stop`. */
  model: string | null;
  /** The engine's files are not in the folder the app looks at, so its own list was used. */
  fromEngine?: boolean;
  /** Another model than the wanted one is used, and why. */
  note: string | null;
  stop: string | null;
}

/**
 * Only a model that is whole on disk, and only when Standard's folder has a weight
 * file. Otherwise the engine starts a download of several GB in the middle of
 * loading, even for another model (docs/ENGINE_NOTES.md §2a).
 */
export function decidePlanningLoad(input: {
  choice: PlanningModelName | null;
  fallback: string;
  whole: (name: string) => boolean;
  /** The engine finds a weight file in Standard's folder, whole or not. */
  standardThere: boolean;
  /** setupCommand(). */
  command: string;
}): PlanningLoad {
  const { choice, fallback, whole, standardThere, command } = input;
  if (!standardThere) {
    return {
      model: null,
      note: null,
      stop: `${planningLabel(STANDARD)} is not on this computer. The music engine needs its files even when another planning model is used, and would download several GB without showing it. ${howToGetStandard(command)}`,
    };
  }
  const wanted = choice ?? fallback;
  const model = [wanted, fallback, SMALL, STANDARD, LARGE].find(whole) ?? null;
  if (model === null) {
    return {
      model,
      note: null,
      stop: `No planning model is whole on this computer. You can download ${planningLabel(SMALL)} in Settings, under This computer. ${howToRepairStandard(command)}`,
    };
  }
  const note =
    model === wanted
      ? null
      : `The files of ${planningLabel(wanted)} are missing or cut short, so ${planningLabel(model)} is used instead.`;
  return { model, note, stop: null };
}

/** What GET /health of the engine on this computer says about loaded models. */
export interface LocalEngineHealth {
  state: "offline" | "starting" | "ready";
  llmInitialized: boolean;
  loadedModel: string | null;
  loadedLmModel: string | null;
  booting?: boolean;
}

export function describeInUse(installed: boolean, health: LocalEngineHealth): string {
  if (health.llmInitialized && health.loadedLmModel) return `${planningLabel(health.loadedLmModel)} is loaded now.`;
  if (health.state === "offline") {
    return installed
      ? "The music engine is not running, so no model is loaded."
      : "The music engine is not installed, so no model is loaded.";
  }
  if (health.booting) return "The music engine is still starting. It loads its models for the first song.";
  // It answers with the configured name even before loading. No name: no answer in time.
  if (health.loadedModel === null) return "The music engine is busy and did not say which model is loaded.";
  return health.state === "ready"
    ? "The music engine is running, but no planning model is loaded."
    : "The music engine is running. It loads its models for the first song.";
}

// ── 2. Writing model (Ollama) ───────────────────────────────────────────────

export interface WriterOption {
  tag: string;
  label: string;
  downloadBytes: number;
}

/** Smallest first. Only their sizes are known: no song made with one of them is on
 *  record, so the page says which would fit and suggests none. Sizes: the sum of the files in each model's manifest, read on
 *  2026-12-24. The four addresses are in docs/DECISIONS.md. */
export const WRITER_MODELS = [
  { tag: "dolphin3:8b", label: "Dolphin 3 (8B)", downloadBytes: 4_920_757_165 },
  { tag: "gemma4:12b-it-qat", label: "Gemma 4 (12B)", downloadBytes: 7_151_003_208 },
  { tag: "gemma4:26b-a4b-it-qat", label: "Gemma 4 (26B)", downloadBytes: 15_634_199_400 },
  { tag: "gemma4:31b", label: "Gemma 4 (31B)", downloadBytes: 20_385_457_992 },
] as const satisfies readonly WriterOption[];

export const WRITER_TAGS = WRITER_MODELS.map((m) => m.tag) as [string, ...string[]];

/** Our guess for the system and the app, in GB of memory (room-limits.ts says what a GB is). */
export const SYSTEM_RESERVED_GB = 4;
/** A model needs more memory than its files. Our guess. */
export const MEMORY_FACTOR = 1.2;

function planningBytes(name: string): number {
  return PLANNING_MODELS.find((m) => m.name === name)?.downloadBytes ?? 0;
}

/** The one local writing run on record, 2026-12-24: granite3.3:8b in Ollama, asked by Wavesmith.
 *  The engine was running, but no models were loaded: evidence in docs/ENGINE_NOTES.md §9a. */
export const WRITER_TRIED = `An 8B model (Granite 3.3) wrote lyrics in 24 seconds on a Mac with ${TESTED_MAC_GB} GB. The music engine was running there, but had not loaded its models yet.`;

/** In bytes: for the system and for the music engine at its measured peak. A smaller planning model than
 *  Standard was not measured, so it saves nothing here. */
export function reservedBytes(planningModel: string): number {
  const more = Math.max(0, planningBytes(planningModel) - planningBytes(STANDARD));
  return (SYSTEM_RESERVED_GB + ENGINE_PEAK_GB) * GB + MEMORY_FACTOR * more;
}

/** The largest download, in bytes, that still fits beside the engine. */
export function writerBudgetBytes(memoryGb: number, planningModel: string): number {
  return Math.max(0, memoryGb * GB - reservedBytes(planningModel)) / MEMORY_FACTOR;
}

export interface WriterAdvice {
  model: WriterOption;
  /** False when even the smallest does not fit the rule. */
  fits: boolean;
  reason: string;
}

/**
 * `memoryGb`: the card's memory with an NVIDIA card, else the computer's.
 * `planningModels`: loaded, loaded next and suggested. Room is kept for the
 * largest, so that this suggestion and the one for the planning model fit together.
 */
export function adviseWriter(memoryGb: number, planningModels: Array<string | null>): WriterAdvice {
  const beside = planningModels.reduce<string>(
    (most, name) => (name !== null && planningBytes(name) > planningBytes(most) ? name : most),
    STANDARD,
  );
  const fitting = WRITER_MODELS.filter((m) => m.downloadBytes <= writerBudgetBytes(memoryGb, beside));
  const best = fitting.at(-1);
  const rule =
    `A rule of thumb: Wavesmith sets aside ${memoryText(reservedBytes(beside))} of memory. ` +
    `That is ${SYSTEM_RESERVED_GB} GB for the system and ${memoryText(reservedBytes(beside) - SYSTEM_RESERVED_GB * GB)} for the music engine at its peak with ${planningLabel(beside)}` +
    (beside === STANDARD ? ", as measured on one Mac. " : `: ${ENGINE_PEAK_GB} GB measured on one Mac with ${planningLabel(STANDARD)}, and the rest estimated from file sizes. `) +
    `The writing model counts as ${MEMORY_FACTOR} times its download.`;
  const gb = Math.round(memoryGb);
  if (!best) {
    return {
      model: WRITER_MODELS[0],
      fits: false,
      // Not the rule: it would set aside more memory than there is.
      reason: `You can still use a writing model here. ${WRITER_TRIED} The computer may be slow while a model writes, most of all beside a song that is being made: ${gb} GB is less than both need at once. The larger models below were not tried.`,
    };
  }
  return { model: best, fits: true, reason: `By its size, this is the largest that fits beside the music engine in ${gb} GB. ${rule}` };
}

/** Memory, counted as macOS does. */
function memoryText(bytes: number): string {
  return `${Number((bytes / GB).toFixed(1))} GB`;
}

/** What the three memory figures under This computer have to do with each other. */
export const MEMORY_FIGURES = `“Memory for models” is what the music engine’s check counts on, and the figure beside each planning model is what its makers say that one model needs. A whole song needs more, because several models work together: on one Mac with ${TESTED_MAC_GB} GB they took ${ENGINE_REST_GB} GB once loaded, and up to ${ENGINE_PEAK_GB} GB for some seconds in each song. The computer puts what does not fit on its startup disk, which works but is slower.`;

/** Download sizes are shown as sold: 1 GB is a thousand million bytes. */
export function formatGb(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

// ── What GET /api/system returns ────────────────────────────────────────────

export interface DownloadView {
  kind: "planning" | "writer";
  model: string;
  label: string;
  state: "running" | "done" | "failed" | "cancelled";
  completedBytes: number;
  totalBytes: number;
  /** What went wrong, or what happened to the files. */
  message: string | null;
}

export interface PlanningModelView {
  name: PlanningModelName;
  label: string;
  note: string;
  downloadBytes: number;
  memoryGb: number;
  separate: boolean;
  /** "partial": files of a download that stopped. "unknown": demo mode did not look. */
  state: "ready" | "partial" | "missing" | "unknown";
  bytesOnDisk: number;
  untried: string | null;
  /** See LARGER_WARNING. */
  larger: boolean;
  downloadRefusal: string | null;
}

export interface SystemReport {
  demo: boolean;
  setupRunning: boolean;
  /** What to type in Terminal to get missing models. */
  setupCommand: string;
  chip: string;
  memoryGb: number;
  gpu: { kind: GpuKind; name: string };
  engine: PlanningAdvice & { installed: boolean; checkFailed: boolean; inUse: string; loaded: string | null };
  planning: {
    models: PlanningModelView[];
    /** What the engine is asked to load next. */
    next: PlanningLoad;
  };
  writer: {
    ollama: "running" | "stopped" | "absent" | "unknown";
    installed: Array<{ name: string; bytes: number }>;
    /** The model Generate lyrics asks for. */
    chosen: string;
    advice: WriterAdvice;
  };
  download: DownloadView | null;
}
