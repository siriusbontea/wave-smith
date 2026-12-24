/**
 * lib/client/providers.ts — browser-side fetch helpers and response shapes for
 * the lyric-writer / music-engine choices (mirrors app/api/providers/*).
 */
import type {
  ApiPresetId,
  LyricsProviderId,
  MusicProviderId,
  SecretName,
} from "@/lib/providers/catalog";

export interface AppSettingsView {
  lyricsProvider: LyricsProviderId;
  lyricsLocalModel: string;
  lyricsApiPreset: ApiPresetId;
  lyricsApiBaseUrl: string;
  lyricsApiModel: string;
  grokCliModel: string;
  musicProvider: MusicProviderId;
  elevenLabsModel: string;
  lyriaModel: string;
  engineLmModel: string;
}

export interface SecretStatusView {
  set: boolean;
  source: "app" | "environment" | null;
  hint: string | null;
}

export interface ProvidersView {
  settings: AppSettingsView;
  secrets: Record<SecretName, SecretStatusView>;
  lyrics: { provider: LyricsProviderId; available: boolean; reason: string | null; model: string | null };
  ollama: { running: boolean; models: Array<{ name: string; sizeBytes: number }> };
  grok: { installed: boolean; signedIn: boolean; models: string[]; defaultModel: string | null } | null;
  music: { provider: MusicProviderId; ready: boolean; problem: string | null };
  mockEngine: boolean;
}

interface ErrorBody {
  error?: string;
  issues?: Array<{ path: Array<string | number>; message: string }>;
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok) {
    const issue = body?.issues?.[0];
    throw new Error(body?.error && !issue ? body.error : issue ? issue.message : `Request failed (${res.status})`);
  }
  return body as T;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function fetchProviders(opts: { grok?: boolean } = {}, signal?: AbortSignal): Promise<ProvidersView> {
  const res = await fetch(`/api/providers${opts.grok ? "?grok=1" : ""}`, { cache: "no-store", signal });
  return jsonOrThrow<ProvidersView>(res);
}

export async function patchProviders(patch: Partial<AppSettingsView>): Promise<AppSettingsView> {
  const res = await fetch("/api/providers", { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(patch) });
  return (await jsonOrThrow<{ settings: AppSettingsView }>(res)).settings;
}

export async function saveSecret(name: SecretName, value: string): Promise<void> {
  const res = await fetch("/api/providers/secrets", {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ name, value }),
  });
  await jsonOrThrow<{ ok: true }>(res);
}

export async function removeSecret(name: SecretName): Promise<void> {
  const res = await fetch("/api/providers/secrets", {
    method: "DELETE",
    headers: JSON_HEADERS,
    body: JSON.stringify({ name }),
  });
  await jsonOrThrow<{ ok: true }>(res);
}

export async function fetchApiModels(preset: ApiPresetId, baseUrl?: string): Promise<string[]> {
  const params = new URLSearchParams({ preset });
  if (baseUrl) params.set("baseUrl", baseUrl);
  const res = await fetch(`/api/providers/models?${params.toString()}`, { cache: "no-store" });
  return (await jsonOrThrow<{ models: string[] }>(res)).models;
}

export interface WriterTestResult {
  ok: boolean;
  provider?: LyricsProviderId;
  model?: string | null;
  seconds?: number;
  sample?: string[];
  error?: string;
}

export async function testWriter(): Promise<WriterTestResult> {
  const res = await fetch("/api/providers/test", { method: "POST" });
  const body = (await res.json().catch(() => null)) as WriterTestResult | null;
  return body ?? { ok: false, error: `Request failed (${res.status})` };
}

export async function polishDescription(idea: string): Promise<string> {
  const res = await fetch("/api/assist", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ task: "polish", idea }),
  });
  return (await jsonOrThrow<{ description: string }>(res)).description;
}

export async function suggestTitles(prompt: string, lyrics?: string): Promise<string[]> {
  const res = await fetch("/api/assist", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ task: "titles", prompt, ...(lyrics ? { lyrics } : {}) }),
  });
  return (await jsonOrThrow<{ titles: string[] }>(res)).titles;
}
