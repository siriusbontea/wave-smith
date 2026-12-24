/**
 * lib/setup/hardware.ts — what this computer is, and what suits it.
 * Reads only. Nothing here changes the computer or downloads anything.
 *
 * Data flow: GET /api/system → describeSystem() → Settings → Engine → "This
 * computer". In demo mode only the chip and the memory are read: no uv, no
 * engine folder, no Ollama, no network.
 */
import fs from "node:fs";
import os from "node:os";
import { env } from "@/lib/env";
import { getEngineClient } from "@/lib/engine";
import { engineInstalled, enginePath } from "@/lib/engine/paths";
import { getPlanningChoice, planningLoad } from "@/lib/engine/planning-model";
import { writerModel } from "@/lib/lyrics/writer-model";
import { downloadView } from "./downloads";
import { folderBytes, modelFolder, modelReady } from "./model-files";
import { listWriterModels } from "./ollama";
import { findProgram, helperEnv, readProgram } from "./programs";
import {
  advisePlanning,
  adviseWriter,
  appleUsableGb,
  describeInUse,
  downloadRefusal,
  type EngineSelfReport,
  type GpuKind,
  largerThanSuggested,
  parseEngineSelfReport,
  parseNvidiaSmi,
  PLANNING_MODELS,
  type PlanningAdvice,
  type SystemReport,
} from "./recommend";
import { setupCommand } from "./setup-command";
import { readSetupStatus } from "./status";

const GIB = 1024 ** 3;

/** The tier's own `recommended_lm_model` field: see docs/ENGINE_NOTES.md §2a. */
const SELF_CHECK = [
  "import json",
  "from acestep.gpu_config import get_gpu_config",
  "c = get_gpu_config()",
  "print(json.dumps({'tier': c.tier, 'usableGb': c.gpu_memory_gb, 'recommended': c.recommended_lm_model, 'available': list(c.available_lm_models)}))",
].join("\n");

/** Starting Python takes seconds. A good answer is kept until the app ends, a failure for a minute. */
const RETRY_AFTER_MS = 60_000;

interface Checks {
  engine?: { answer: Promise<EngineSelfReport | null>; failedAt: number | null };
  gpu?: Promise<{ kind: GpuKind; name: string; usableGb: number }>;
}
const globalForChecks = globalThis as unknown as { __wavesmithHardware?: Checks };

function checks(): Checks {
  return (globalForChecks.__wavesmithHardware ??= {});
}

/** Ask the engine, in its own Python environment and without network. */
export async function engineSelfReport(): Promise<EngineSelfReport | null> {
  // During setup the environment may be half written.
  if (env.MOCK_ENGINE || !engineInstalled() || readSetupStatus(env.dataDir).running) return null;
  const all = checks();
  const failedAt = all.engine?.failedAt ?? null;
  if (!all.engine || (failedAt !== null && Date.now() - failedAt > RETRY_AFTER_MS)) {
    const entry: NonNullable<Checks["engine"]> = { answer: runSelfCheck(), failedAt: null };
    void entry.answer.then((answer) => {
      if (!answer) entry.failedAt = Date.now();
    });
    all.engine = entry;
  }
  return all.engine.answer;
}

async function runSelfCheck(): Promise<EngineSelfReport | null> {
  const uv = findProgram("uv");
  if (!uv) return null;
  const args = ["run", "--no-sync", "--offline", "--directory", enginePath(), "python", "-c", SELF_CHECK];
  const out = await readProgram(uv, args, 90_000, helperEnv({ HF_HUB_OFFLINE: "1" }));
  return out === null ? null : parseEngineSelfReport(out);
}

function detectGpu(memoryGb: number): Promise<{ kind: GpuKind; name: string; usableGb: number }> {
  return (checks().gpu ??= (async () => {
    if (process.platform === "darwin") {
      return process.arch === "arm64"
        ? { kind: "apple" as const, name: "Built in, shares the memory", usableGb: appleUsableGb(memoryGb) }
        : { kind: "none" as const, name: "No Apple Silicon chip", usableGb: 0 };
    }
    const smi = env.MOCK_ENGINE ? null : findProgram("nvidia-smi");
    const out = smi
      ? await readProgram(smi, ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], 5000)
      : null;
    const card = out ? parseNvidiaSmi(out) : null;
    return card ? { kind: "nvidia" as const, ...card } : { kind: "none" as const, name: "No NVIDIA card found", usableGb: 0 };
  })());
}

/** What the planning model should be, from the engine if it can say. */
export async function planningAdvice(): Promise<PlanningAdvice & { gpu: { kind: GpuKind; name: string; usableGb: number } }> {
  const memoryGb = os.totalmem() / GIB;
  const [gpu, own] = await Promise.all([detectGpu(memoryGb), engineSelfReport()]);
  return { ...advisePlanning({ own, gpu: gpu.kind, estimatedGb: gpu.usableGb, memoryGb }), gpu };
}

export function ollamaInstalled(): boolean {
  return findProgram("ollama") !== null || fs.existsSync("/Applications/Ollama.app");
}

export async function describeSystem(): Promise<SystemReport> {
  const memoryGb = os.totalmem() / GIB;
  const demo = env.MOCK_ENGINE;
  const setupRunning = readSetupStatus(env.dataDir).running;
  const installed = !demo && engineInstalled();
  const [{ gpu, ...advice }, health, writers] = await Promise.all([
    planningAdvice(),
    demo ? null : getEngineClient().health().catch(() => null),
    demo ? null : listWriterModels(),
  ]);
  const local = health ?? { state: "offline" as const, llmInitialized: false, loadedModel: null, loadedLmModel: null };
  const next = demo ? { model: getPlanningChoice() ?? env.ENGINE_INIT_LM_MODEL, note: null, stop: null } : await planningLoad();
  const loaded = local.llmInitialized ? local.loadedLmModel : null;
  return {
    demo,
    setupRunning,
    setupCommand: setupCommand(),
    chip: os.cpus()[0]?.model.trim() || "Unknown",
    memoryGb,
    gpu: { kind: gpu.kind, name: gpu.name },
    engine: {
      ...advice,
      installed,
      checkFailed: installed && !setupRunning && advice.source === "estimate",
      inUse: demo ? "Demo mode loads no model." : describeInUse(installed, local),
      loaded,
    },
    planning: {
      models: PLANNING_MODELS.map((model) => {
        const bytesOnDisk = demo ? 0 : folderBytes(modelFolder(model.name));
        const state = demo ? "unknown" : modelReady(model.name) ? "ready" : bytesOnDisk > 0 ? "partial" : "missing";
        return {
          ...model,
          bytesOnDisk,
          state,
          larger: largerThanSuggested(model.name, advice),
          downloadRefusal: downloadRefusal(model.name, advice),
        };
      }),
      next,
    },
    writer: {
      ollama: demo ? "unknown" : writers ? "running" : ollamaInstalled() ? "stopped" : "absent",
      installed: writers ?? [],
      chosen: writerModel(),
      // An NVIDIA card runs the writer too. Otherwise it shares the computer's memory.
      advice: adviseWriter(gpu.kind === "nvidia" ? gpu.usableGb : memoryGb, [
        loaded,
        next.model,
        advice.noneSuggested ? null : advice.recommended,
      ]),
    },
    download: downloadView(),
  };
}
