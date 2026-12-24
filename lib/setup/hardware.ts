/**
 * lib/setup/hardware.ts — look at this computer and report what matters for
 * choosing models: memory, graphics, free disk space, and which helper
 * programs are installed. Read-only: nothing here changes the machine.
 *
 * Data flow: GET /api/system → scanSystem() → the setup screen and Settings.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "@/lib/env";
import {
  appleUsableGb,
  engineTierFor,
  ENGINE_LM_MODELS,
  parseEngineSelfReport,
  parseNvidiaSmi,
  recommendWriterModel,
  type EngineSelfReport,
  type EngineTier,
  type WriterRecommendation,
} from "./recommend";

const GB = 1024 ** 3;

export interface GpuInfo {
  kind: "apple" | "nvidia" | "none";
  name: string;
  /** Memory the music engine can use for models, in GB. */
  usableGb: number;
}

export interface SystemReport {
  os: "macOS" | "Linux" | "Windows" | "Other";
  arch: string;
  cpu: string;
  cores: number;
  memoryGb: number;
  gpu: GpuInfo;
  /** Free space where songs and the engine's models live. */
  diskFreeGb: number | null;
  /** Free space where Ollama keeps its models. */
  ollamaDiskFreeGb: number | null;
  tools: { ffmpeg: boolean; ollama: boolean; demucs: boolean; basicPitch: boolean };
  engine: {
    installed: boolean;
    tier: EngineTier;
    /** "engine": the engine's own check of this computer. "estimate": our port
     *  of its table, used until the engine is installed. */
    tierSource: "engine" | "estimate";
    /** Planning models found in the engine's checkpoints folder. */
    installedLms: string[];
  };
  writer: WriterRecommendation;
}

function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout) => resolve(err ? null : stdout));
  });
}

/** Is a program on PATH (or at a known per-user location)? */
function hasProgram(name: string, extraDirs: string[] = []): boolean {
  const dirs = [...(process.env.PATH ?? "").split(path.delimiter), ...extraDirs];
  return dirs.some((dir) => {
    if (!dir) return false;
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function freeGb(dir: string): number | null {
  // Walk up to the nearest folder that exists — the target may not be created yet.
  let current = path.resolve(dir);
  for (;;) {
    try {
      const stat = fs.statfsSync(current);
      return (stat.bavail * stat.bsize) / GB;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

async function detectGpu(memoryGb: number): Promise<GpuInfo> {
  if (process.platform === "darwin" && process.arch === "arm64") {
    return { kind: "apple", name: "Apple Silicon graphics (shared memory)", usableGb: appleUsableGb(memoryGb) };
  }
  // nvidia-smi prints one "name, MiB" line per card; the engine uses one card.
  const out = await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
  const card = out ? parseNvidiaSmi(out) : null;
  if (card) return { kind: "nvidia", ...card };
  return { kind: "none", name: "No supported graphics card found", usableGb: 0 };
}

function osName(): SystemReport["os"] {
  if (process.platform === "darwin") return "macOS";
  if (process.platform === "linux") return "Linux";
  if (process.platform === "win32") return "Windows";
  return "Other";
}

/**
 * A path inside the engine folder. Every engine path is built here, behind
 * `turbopackIgnore`: the engine (a Python environment plus ~10 GB of models)
 * sits inside the project folder, and a path the bundler cannot resolve makes
 * it scan for matches — it walked into engine/.venv and the build stopped on a
 * link pointing outside the project. Found on the first real install.
 */
export function enginePath(...parts: string[]): string {
  return path.resolve(/*turbopackIgnore: true*/ env.ENGINE_DIR, ...parts);
}

/** The engine counts as installed once its Python environment exists. */
export function engineInstalled(): boolean {
  return fs.existsSync(/*turbopackIgnore: true*/ enginePath(".venv"));
}

export function engineCheckpointsDir(): string {
  return enginePath("checkpoints");
}

export function engineModelInstalled(model: string): boolean {
  return fs.existsSync(/*turbopackIgnore: true*/ enginePath("checkpoints", model, "model.safetensors"));
}

/** Planning models whose weights are actually on disk (not just a folder). */
export function installedEngineLms(): string[] {
  return ENGINE_LM_MODELS.map((m) => m.name).filter(engineModelInstalled);
}

/**
 * Ask the engine what it makes of this computer, by running its own check
 * (acestep.gpu_config) in its own Python environment. It is the authority: on
 * Apple Silicon it asks the graphics stack how much memory it may use, which
 * our estimate can only approximate — on the 32 GB development Mac the engine
 * reports 25.0 GB ("unlimited", Large model) where 75 % of memory gives 24.0
 * (one tier lower). Takes about three seconds, so the answer is kept for the
 * life of the process. Never run in demo mode or before the engine exists.
 */
const SELF_REPORT_SCRIPT = [
  "import json",
  "from acestep.gpu_config import get_gpu_config, get_recommended_lm_model",
  "c = get_gpu_config()",
  "print(json.dumps({'tier': c.tier, 'gpuMemoryGb': c.gpu_memory_gb, 'recommendedLm': get_recommended_lm_model(c), 'availableLms': list(c.available_lm_models)}))",
].join("\n");

const selfReportCache = globalThis as unknown as { __wsEngineSelfReport?: Promise<EngineSelfReport | null> };

export function engineSelfReport(): Promise<EngineSelfReport | null> {
  if (env.MOCK_ENGINE || !engineInstalled()) return Promise.resolve(null);
  selfReportCache.__wsEngineSelfReport ??= new Promise((resolve) => {
    const childEnv = { ...process.env };
    delete childEnv.VIRTUAL_ENV;
    execFile(
      "uv",
      ["run", "--no-sync", "--directory", enginePath(), "python", "-c", SELF_REPORT_SCRIPT],
      { timeout: 60_000, env: childEnv },
      (err, stdout) => {
        const report = err ? null : parseEngineSelfReport(stdout);
        // A failed check is not remembered: the next visit tries again.
        if (!report) selfReportCache.__wsEngineSelfReport = undefined;
        resolve(report);
      },
    );
  });
  return selfReportCache.__wsEngineSelfReport;
}

export async function scanSystem(): Promise<SystemReport> {
  const memoryGb = os.totalmem() / GB;
  const cpus = os.cpus();
  const [detected, own] = await Promise.all([detectGpu(memoryGb), engineSelfReport()]);
  // Where the engine has looked for itself, its figure replaces the estimate.
  const gpu: GpuInfo = own && detected.kind !== "none" ? { ...detected, usableGb: own.usableGb } : detected;
  const userBin = path.join(os.homedir(), ".local", "bin");
  const ollamaModels = process.env.OLLAMA_MODELS ?? path.join(os.homedir(), ".ollama", "models");
  return {
    os: osName(),
    arch: process.arch,
    cpu: cpus[0]?.model.trim() ?? "Unknown processor",
    cores: cpus.length,
    memoryGb,
    gpu,
    diskFreeGb: freeGb(env.dataDir),
    ollamaDiskFreeGb: freeGb(ollamaModels),
    tools: {
      ffmpeg: hasProgram("ffmpeg"),
      ollama: hasProgram("ollama") || fs.existsSync("/Applications/Ollama.app"),
      demucs: Boolean(env.DEMUCS_BIN) || hasProgram("demucs", [userBin]),
      basicPitch: Boolean(env.BASIC_PITCH_BIN) || hasProgram("basic-pitch", [userBin]),
    },
    engine: {
      installed: engineInstalled(),
      tier: own?.tier ?? engineTierFor(gpu.usableGb),
      tierSource: own ? "engine" : "estimate",
      installedLms: installedEngineLms(),
    },
    // An NVIDIA card is where the writer runs too; otherwise it shares system memory.
    writer: recommendWriterModel(gpu.kind === "nvidia" ? gpu.usableGb : memoryGb),
  };
}
