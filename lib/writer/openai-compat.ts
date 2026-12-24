/**
 * lib/writer/openai-compat.ts — pay-per-use writers that speak the OpenAI
 * chat-completions format: xAI, OpenAI, Google Gemini (compatibility layer),
 * OpenRouter, or any compatible server the person runs themselves.
 *
 * The request is deliberately the smallest one every provider accepts —
 * {model, messages}. No temperature and no token cap: reasoning models at
 * several providers reject or ignore a custom temperature, and a small cap can
 * be spent entirely on hidden reasoning, returning empty text (provider docs,
 * docs/PROVIDERS.md).
 *
 * The key is read at call time and only ever placed in the Authorization
 * header of a request to the configured address.
 */
import { WriterError, type CompletionRequest, type TextWriter, type WriterStatus } from "./types";

export interface OpenAiCompatConfig {
  /** Shown in messages, e.g. "xAI (Grok)". */
  label: string;
  baseUrl: string;
  model: string;
  /** null = no key (allowed for servers on this computer). */
  apiKey: string | null;
  /** Local servers need no key; hosted services do. */
  keyRequired: boolean;
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

function headers(apiKey: string | null): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

/** Pull a human-readable message out of the usual error body shapes. */
async function errorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const msg =
      typeof body.error === "string"
        ? body.error
        : typeof body.error?.message === "string"
          ? body.error.message
          : typeof body.message === "string"
            ? body.message
            : "";
    return msg.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

function explain(label: string, status: number, detail: string): string {
  if (status === 401 || status === 403) return `${label} did not accept the API key.`;
  if (status === 402) return `${label} says the account has no credit left.`;
  if (status === 404) return `${label} does not know the model or address — check the model name.`;
  if (status === 429) return `${label} says a rate or spending limit was reached. Try again shortly.`;
  return `${label} returned an error (${status})${detail ? `: ${detail}` : "."}`;
}

/** Model names the service offers to this key. */
export async function listCompatModels(cfg: Omit<OpenAiCompatConfig, "model">): Promise<string[]> {
  let res: Response;
  try {
    res = await fetch(joinUrl(cfg.baseUrl, "/models"), {
      headers: headers(cfg.apiKey),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new WriterError(`Could not reach ${cfg.label}. Check the address and your connection.`);
  }
  if (!res.ok) throw new WriterError(explain(cfg.label, res.status, await errorDetail(res)));
  const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
  return (body.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .sort((a, b) => a.localeCompare(b));
}

export class OpenAiCompatWriter implements TextWriter {
  readonly provider = "api" as const;

  constructor(private readonly cfg: OpenAiCompatConfig) {}

  /** Settings-only check: a status call must never spend money. */
  async status(): Promise<WriterStatus> {
    const { cfg } = this;
    if (!cfg.baseUrl) {
      return { available: false, reason: "Enter the server address in Settings.", model: cfg.model || null };
    }
    if (cfg.keyRequired && !cfg.apiKey) {
      return { available: false, reason: `Add your ${cfg.label} API key in Settings.`, model: cfg.model || null };
    }
    if (!cfg.model) {
      return { available: false, reason: `Choose a ${cfg.label} model in Settings.`, model: null };
    }
    return { available: true, reason: null, model: cfg.model };
  }

  async complete(req: CompletionRequest): Promise<string> {
    const { cfg } = this;
    let res: Response;
    try {
      res = await fetch(joinUrl(cfg.baseUrl, "/chat/completions"), {
        method: "POST",
        headers: headers(cfg.apiKey),
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
        }),
        signal: AbortSignal.timeout(req.timeoutMs ?? 120_000),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        throw new WriterError(`${cfg.label} took too long to answer. Try again.`);
      }
      throw new WriterError(`Could not reach ${cfg.label}. Check your connection.`);
    }
    if (!res.ok) throw new WriterError(explain(cfg.label, res.status, await errorDetail(res)));

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: unknown; refusal?: unknown }; finish_reason?: unknown }>;
    };
    const choice = body.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content === "string" && content.trim()) return content;
    if (typeof choice?.message?.refusal === "string" && choice.message.refusal.trim()) {
      throw new WriterError(`${cfg.label} declined this request: ${choice.message.refusal.slice(0, 300)}`);
    }
    if (choice?.finish_reason === "content_filter") {
      throw new WriterError(`${cfg.label} blocked this request under its content rules.`);
    }
    throw new WriterError(`${cfg.label} returned no text. Try again.`);
  }
}
