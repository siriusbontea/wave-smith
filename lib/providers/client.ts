/**
 * lib/providers/client.ts — one lyric request to the service the person chose.
 *
 * Uses the same songwriter prompt and reply parser as Grok hybrid
 * (lib/grok/plan.ts). Differences from that client, and why:
 *  - only {model, messages} is sent, because some models reject a temperature;
 *  - a redirect is not followed, so a server cannot pass the request, or the
 *    key, on to another address (this computer's own ports included);
 *  - the reply is read up to a limit, so an endless one cannot fill memory;
 *  - an error is a kind, never the service's own text: some services repeat
 *    part of the key in it.
 */
import {
  buildGrokMessages,
  GrokRefusalError,
  parseGrokPlan,
  ReplyTooLongError,
  type SongPlan,
} from "@/lib/grok/plan";
import type { LyricsBrief } from "@/lib/lyrics/types";
import { LYRIC_SERVICES, sentenceStart, type ServiceId } from "./catalog";
import { KEY_PATTERN } from "./keys";
import type { ReadyService } from "./service";

/** A server on this computer can be as slow as Ollama, which gets the same three minutes. */
const TIMEOUT_MS = 120_000;
const CUSTOM_TIMEOUT_MS = 180_000;
export const MAX_REPLY_BYTES = 1024 * 1024;

export type ServiceErrorKind =
  | "offline"
  | "timeout"
  | "redirect"
  | "too-long"
  | "key"
  | "key-missing"
  | "key-shape"
  | "forbidden"
  | "credit"
  | "limit"
  | "not-found"
  | "bad-request"
  | "refused"
  | "unusable"
  | "server";

export class ServiceError extends Error {
  constructor(readonly kind: ServiceErrorKind) {
    super(`Lyric service: ${kind}`);
    this.name = "ServiceError";
  }
}

/** What happened, in one sentence. The caller adds what happens next. */
export function explainServiceError(err: unknown, id: ServiceId): string {
  const { name } = LYRIC_SERVICES[id];
  const who = sentenceStart(name);
  switch (err instanceof ServiceError ? err.kind : "server") {
    case "offline":
      return id === "custom"
        ? `Couldn't get an answer from ${name}. Check that the server is running and the address is right.`
        : `Couldn't get an answer from ${name}. Check the internet connection.`;
    case "timeout":
      return `${who} took too long to answer.`;
    case "redirect":
      return `${who} tried to pass the request on to another address, so Wavesmith stopped.`;
    case "too-long":
      return `${who} sent far more than a song, so Wavesmith stopped reading.`;
    case "key":
      return `${who} rejected the API key.`;
    case "key-missing":
      return `${who} asks for an API key, and none is set.`;
    case "key-shape":
      return `The API key for ${name} has a space or a character a key can't have. Enter it again.`;
    case "forbidden":
      return `${who} did not allow this request. The key may not cover this model, or the request may be against its rules.`;
    case "credit":
      return `${who} says the account has no credit left.`;
    case "limit":
      return `${who} says you have reached a rate or spending limit.`;
    case "not-found":
      return `${who} doesn't know that model or address. Check the model name in Settings.`;
    case "bad-request":
      return `${who} didn't accept the request. Check the model name and the key in Settings.`;
    case "refused":
      return `${who} declined this lyric request under its own rules.`;
    case "unusable":
      return `${who} answered, but not with lyrics Wavesmith can use.`;
    case "server":
      return `${who} had a problem and didn't answer properly.`;
  }
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_REPLY_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new ServiceError("too-long");
    }
    text += decoder.decode(value, { stream: true });
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function parseJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    // Google wraps an error in a list.
    return asRecord(Array.isArray(value) ? value[0] : value);
  } catch {
    return {};
  }
}

function errorKind(status: number, error: unknown): ServiceErrorKind {
  const { code, type, message } = asRecord(error);
  const words = [code, type, message].filter((v) => typeof v === "string").join(" ");
  if (status < 500 && /content.?(?:policy|filter)|moderation|flagged/i.test(words)) return "refused";
  if (status === 401) return "key";
  if (status === 402) return "credit";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 408) return "timeout";
  if (status === 429) return "limit";
  if (status >= 400 && status < 500) return "bad-request";
  return "server";
}

function planFrom(text: string): SongPlan {
  const body = parseJson(text);
  // Some gateways answer 200 and put the failure in the body.
  if (body.error && !body.choices) {
    const code = asRecord(body.error).code;
    throw new ServiceError(errorKind(typeof code === "number" ? code : 500, body.error));
  }
  const choice = asRecord(Array.isArray(body.choices) ? body.choices[0] : null);
  const message = asRecord(choice.message);
  if (choice.finish_reason === "content_filter" || (typeof message.refusal === "string" && message.refusal.trim())) {
    throw new ServiceError("refused");
  }
  // "stop" is the only normal ending. "length", "error" and the rest are half a
  // song. A few small servers leave the field out or null, which says nothing is wrong.
  const finished = choice.finish_reason == null || choice.finish_reason === "stop";
  if (typeof message.content !== "string" || !finished) throw new ServiceError("unusable");
  // Some models think out loud first.
  const answer = (message.content.split("</think>").pop() ?? "").trim();
  if (answer.startsWith("<think>")) throw new ServiceError("unusable");
  try {
    return parseGrokPlan(answer);
  } catch (err) {
    if (err instanceof GrokRefusalError) throw new ServiceError("refused");
    throw new ServiceError(err instanceof ReplyTooLongError ? "too-long" : "unusable");
  }
}

/** `abandoned` stops the request when nobody is waiting for it any more. */
export async function planWithService(
  service: ReadyService,
  brief: LyricsBrief,
  abandoned: AbortSignal,
): Promise<SongPlan> {
  const { id, baseUrl, model, key } = service;
  if (key && !KEY_PATTERN.test(key)) throw new ServiceError("key-shape");
  const timeout = AbortSignal.timeout(id === "custom" ? CUSTOM_TIMEOUT_MS : TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({ model, messages: buildGrokMessages(brief) }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([timeout, abandoned]),
    });
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      void res.body?.cancel().catch(() => undefined);
      throw new ServiceError("redirect");
    }
    const text = await readLimited(res);
    if (!res.ok) throw new ServiceError(errorKind(res.status, parseJson(text).error));
    return planFrom(text);
  } catch (err) {
    if (err instanceof ServiceError) throw err.kind === "key" && !key ? new ServiceError("key-missing") : err;
    // The original error is dropped on purpose: it can quote a header.
    throw new ServiceError(timeout.aborted || asRecord(err).name === "TimeoutError" ? "timeout" : "offline");
  }
}
