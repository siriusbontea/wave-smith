/**
 * lib/client/setup.ts — browser-side helpers for the setup screen: the
 * hardware report and the two model downloads (mirrors app/api/system and
 * app/api/setup/*).
 */
import type { EngineTier, WriterModelOption, WriterRecommendation } from "@/lib/setup/recommend";

export interface SystemView {
  os: "macOS" | "Linux" | "Windows" | "Other";
  arch: string;
  cpu: string;
  cores: number;
  memoryGb: number;
  gpu: { kind: "apple" | "nvidia" | "none"; name: string; usableGb: number };
  diskFreeGb: number | null;
  ollamaDiskFreeGb: number | null;
  tools: { ffmpeg: boolean; ollama: boolean; demucs: boolean; basicPitch: boolean };
  engine: { installed: boolean; tier: EngineTier; tierSource: "engine" | "estimate"; installedLms: string[] };
  writer: WriterRecommendation;
  writerModels: WriterModelOption[];
  engineLmModels: Array<{ name: string; label: string; downloadGb: number; note: string }>;
}

export interface DownloadView {
  state: "idle" | "running" | "done" | "failed";
  completedBytes: number;
  totalBytes: number;
  stage: string | null;
  error: string | null;
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export async function fetchSystem(signal?: AbortSignal): Promise<SystemView> {
  return jsonOrThrow<SystemView>(await fetch("/api/system", { cache: "no-store", signal }));
}

export type DownloadKind = "writer-model" | "engine-model";

export async function startDownload(kind: DownloadKind, model: string): Promise<DownloadView> {
  const res = await fetch(`/api/setup/${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  return jsonOrThrow<DownloadView>(res);
}

export async function fetchDownload(kind: DownloadKind, model: string, signal?: AbortSignal): Promise<DownloadView> {
  const res = await fetch(`/api/setup/${kind}?model=${encodeURIComponent(model)}`, { cache: "no-store", signal });
  return jsonOrThrow<DownloadView>(res);
}
