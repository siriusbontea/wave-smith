/**
 * lib/setup/recommend.ts — from "what is this computer?" to "use this model".
 * Pure functions and plain data, shared by the server and the Settings page.
 *
 * 1. The planning model of the music engine. The engine's own check decides
 *    (lib/setup/hardware.ts runs it). Until there is an engine, a copy of its
 *    table gives an estimate: acestep/gpu_config.py at the pinned v0.1.8.
 * 2. The optional writing model in Ollama. Which one fits is our own rule of
 *    thumb, not a published figure: see writerBudgetBytes().
 *
 * Sizes and their sources: docs/ENGINE_NOTES.md §2a, docs/DECISIONS.md.
 */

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
    untried: null,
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
    /** Shown on the page. The only place that says it: replace it once Large was run. */
    untried: "Wavesmith has not been run with this model yet, on this kind of computer or any other.",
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
  /** Small when none is suggested: the lightest there is. */
  recommended: PlanningModelName;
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
  return { source: own ? "engine" : "estimate", tier, usableGb, recommended: recommended ?? SMALL, noneSuggested: recommended === null, available, reason };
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
}

export function describeInUse(installed: boolean, health: LocalEngineHealth): string {
  if (health.llmInitialized && health.loadedLmModel) return `${planningLabel(health.loadedLmModel)} is loaded now.`;
  if (health.state === "offline") {
    return installed
      ? "The music engine is not running, so no model is loaded."
      : "The music engine is not installed, so no model is loaded.";
  }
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

/** Smallest first. Sizes: the sum of the files in each model's manifest, read on
 *  2026-12-24. The four addresses are in docs/DECISIONS.md. */
export const WRITER_MODELS = [
  { tag: "dolphin3:8b", label: "Dolphin 3 (8B)", downloadBytes: 4_920_757_165 },
  { tag: "gemma4:12b-it-qat", label: "Gemma 4 (12B)", downloadBytes: 7_151_003_208 },
  { tag: "gemma4:26b-a4b-it-qat", label: "Gemma 4 (26B)", downloadBytes: 15_634_199_400 },
  { tag: "gemma4:31b", label: "Gemma 4 (31B)", downloadBytes: 20_385_457_992 },
] as const satisfies readonly WriterOption[];

export const WRITER_TAGS = WRITER_MODELS.map((m) => m.tag) as [string, ...string[]];

/** Song model, text encoder and VAE of the engine: their files, measured on disk 2026-12-24. */
export const ENGINE_FILES_BYTES = 4_791_777_711 + 1_207_471_006 + 337_431_813;
/** Our guess for the system and the app. */
export const SYSTEM_RESERVED_BYTES = 4e9;
/** A model needs more memory than its files. Our guess. */
export const MEMORY_FACTOR = 1.2;

function planningBytes(name: string): number {
  return PLANNING_MODELS.find((m) => m.name === name)?.downloadBytes ?? 0;
}

/** Set aside for the system and for the music engine with this planning model. */
export function reservedBytes(planningModel: string): number {
  return SYSTEM_RESERVED_BYTES + MEMORY_FACTOR * (ENGINE_FILES_BYTES + planningBytes(planningModel));
}

/** The largest download that still fits. A rule of thumb of ours, from file sizes.
 *  1 GB counts as 1e9 bytes although memory has a little more: on the careful side. */
export function writerBudgetBytes(memoryGb: number, planningModel: string): number {
  return Math.max(0, memoryGb * 1e9 - reservedBytes(planningModel)) / MEMORY_FACTOR;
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
    SMALL,
  );
  const best = WRITER_MODELS.findLast((m) => m.downloadBytes <= writerBudgetBytes(memoryGb, beside));
  const rule =
    `A rule of thumb from file sizes, not a measurement: Wavesmith sets aside ${formatGb(reservedBytes(beside))} of memory. ` +
    `That is ${formatGb(SYSTEM_RESERVED_BYTES)} for the system, and ${MEMORY_FACTOR} times the files of the music engine (${formatGb(ENGINE_FILES_BYTES)}) and of the planning model ${planningLabel(beside)} (${formatGb(planningBytes(beside))}). ` +
    `The writing model also counts as ${MEMORY_FACTOR} times its download.`;
  const gb = Math.round(memoryGb);
  return best
    ? { model: best, fits: true, reason: `The largest of these that fits in ${gb} GB. ${rule}` }
    : { model: WRITER_MODELS[0], fits: false, reason: `None of these fits comfortably in ${gb} GB, so this is the smallest. ${rule}` };
}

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
