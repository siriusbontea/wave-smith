/**
 * lib/setup/downloads.ts — the two model downloads the setup screen can start,
 * tracked in memory so the page can poll their progress (polling, not SSE —
 * AGENTS.md invariant 3).
 *
 *   Writing model  → Ollama's own pull API, which streams real progress.
 *   Planning model → the engine's own downloader (`acestep-download --model`),
 *                    run in the engine folder. It prints a terminal progress
 *                    bar we do not parse; progress is the bytes on disk.
 *
 * Both are started only by an explicit click, one at a time per model, and
 * neither needs a restart of the app.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";
import { engineInstalled, engineModelInstalled, enginePath } from "./hardware";
import { ENGINE_LM_MODELS } from "./recommend";

export interface DownloadProgress {
  state: "idle" | "running" | "done" | "failed";
  /** Bytes fetched so far, when known. */
  completedBytes: number;
  /** Total bytes, when known (0 = unknown). */
  totalBytes: number;
  /** What is happening right now, in the downloader's words. */
  stage: string | null;
  error: string | null;
}

const IDLE: DownloadProgress = { state: "idle", completedBytes: 0, totalBytes: 0, stage: null, error: null };

const globalForDownloads = globalThis as unknown as {
  __wavesmithDownloads?: Map<string, DownloadProgress>;
};
function store(): Map<string, DownloadProgress> {
  return (globalForDownloads.__wavesmithDownloads ??= new Map());
}

export function downloadProgress(key: string): DownloadProgress {
  return store().get(key) ?? IDLE;
}

// ── Ollama writing model ────────────────────────────────────────────────────

interface PullLine {
  status?: string;
  digest?: string;
  total?: number;
  completed?: number;
  error?: string;
}

/** Fold one line of Ollama's pull stream into running totals. Exported for tests.
 *  A pull is several files ("layers"); each reports its own total/completed. */
export function foldPullLine(
  layers: Map<string, { total: number; completed: number }>,
  line: PullLine,
): { completedBytes: number; totalBytes: number } {
  if (line.digest && typeof line.total === "number") {
    layers.set(line.digest, { total: line.total, completed: line.completed ?? 0 });
  }
  let completedBytes = 0;
  let totalBytes = 0;
  for (const layer of layers.values()) {
    completedBytes += Math.min(layer.completed, layer.total);
    totalBytes += layer.total;
  }
  return { completedBytes, totalBytes };
}

export function ollamaPullKey(model: string): string {
  return `ollama:${model}`;
}

/** Start pulling a model unless that pull is already running. */
export function startOllamaPull(model: string): DownloadProgress {
  const key = ollamaPullKey(model);
  const existing = store().get(key);
  if (existing?.state === "running") return existing;

  const progress: DownloadProgress = { ...IDLE, state: "running", stage: "Contacting Ollama…" };
  store().set(key, progress);
  const update = (patch: Partial<DownloadProgress>) => store().set(key, { ...store().get(key)!, ...patch });

  void (async () => {
    try {
      const res = await fetch(`${env.LYRICS_LLM_URL}/api/pull`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, stream: true }),
      });
      if (!res.ok || !res.body) {
        update({ state: "failed", error: `Ollama refused the download (HTTP ${res.status}).` });
        return;
      }
      const layers = new Map<string, { total: number; completed: number }>();
      const decoder = new TextDecoder();
      let buffer = "";
      let succeeded = false;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
          if (!raw.trim()) continue;
          let line: PullLine;
          try {
            line = JSON.parse(raw) as PullLine;
          } catch {
            continue;
          }
          if (line.error) {
            update({ state: "failed", error: line.error.slice(0, 300) });
            return;
          }
          if (line.status === "success") succeeded = true;
          update({ ...foldPullLine(layers, line), stage: line.status ?? null });
        }
      }
      update(
        succeeded
          ? { state: "done", stage: "Downloaded" }
          : { state: "failed", error: "The download stopped before it finished. Try again — it resumes where it left off." },
      );
    } catch {
      update({ state: "failed", error: "Could not reach Ollama on this computer — is it running?" });
    }
  })();
  return progress;
}

// ── Engine planning model ───────────────────────────────────────────────────

function dirBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(/*turbopackIgnore: true*/ dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const p = path.join(/*turbopackIgnore: true*/ dir, entry.name);
    try {
      total += entry.isDirectory() ? dirBytes(p) : fs.statSync(/*turbopackIgnore: true*/ p).size;
    } catch {
      /* file vanished mid-walk (temp file renamed) */
    }
  }
  return total;
}

export function engineModelKey(model: string): string {
  return `engine:${model}`;
}

/** Progress for an engine model: bytes on disk against its listed size. */
export function engineModelProgress(model: string): DownloadProgress {
  const key = engineModelKey(model);
  const tracked = store().get(key) ?? IDLE;
  const listed = ENGINE_LM_MODELS.find((m) => m.name === model);
  const installed = engineModelInstalled(model);
  if (tracked.state !== "running") {
    return installed ? { ...IDLE, state: "done", stage: "Downloaded" } : tracked;
  }
  return {
    ...tracked,
    completedBytes: dirBytes(enginePath("checkpoints", model)),
    totalBytes: listed ? listed.downloadGb * 1e9 : 0,
  };
}

/** Run the engine's own downloader for one planning model. */
export function startEngineModelDownload(model: string): DownloadProgress {
  const key = engineModelKey(model);
  if (store().get(key)?.state === "running") return engineModelProgress(model);

  const engineDir = enginePath();
  if (!engineInstalled()) {
    const failed: DownloadProgress = { ...IDLE, state: "failed", error: "The music engine is not installed yet." };
    store().set(key, failed);
    return failed;
  }
  store().set(key, { ...IDLE, state: "running", stage: "Downloading…" });

  // --skip-main: the main bundle is already installed; fetch only this model.
  // VIRTUAL_ENV is removed so uv uses the engine's own environment.
  const childEnv = { ...process.env };
  delete childEnv.VIRTUAL_ENV;
  // The engine folder is given to uv itself (--directory) rather than as the
  // child's working directory: the bundler treats a working directory it cannot
  // resolve as "any folder in the project" and then scans the engine's Python
  // environment, which stops the build once the engine is installed.
  const proc = spawn("uv", ["run", "--directory", engineDir, "acestep-download", "--model", model, "--skip-main"], {
    env: childEnv,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });
  proc.on("error", () => {
    store().set(key, { ...IDLE, state: "failed", error: "Could not start the engine's downloader (is uv installed?)." });
  });
  proc.on("close", (code) => {
    const ok = code === 0 && engineModelInstalled(model);
    store().set(
      key,
      ok
        ? { ...IDLE, state: "done", stage: "Downloaded" }
        : {
            ...IDLE,
            state: "failed",
            error: `The download did not finish${stderr.trim() ? `: ${stderr.trim().split("\n").at(-1)!.slice(0, 200)}` : "."}`,
          },
    );
  });
  return engineModelProgress(model);
}
