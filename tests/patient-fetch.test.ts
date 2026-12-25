/** The request that loads models, against a real server on this computer. */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AceStepClient } from "@/lib/engine/acestep";

let server: http.Server;
let base = "";
let answer: (body: string, res: http.ServerResponse) => void;

beforeEach(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += String(part)));
    req.on("end", () => answer(body, res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  server.close();
});

const envelope = (code: number, error: string | null) => JSON.stringify({ data: {}, code, error });

describe("loading models", () => {
  it("does not go through Node's fetch, which gives up after 5 minutes", async () => {
    const seen: unknown[] = [];
    answer = (body, res) => {
      seen.push(JSON.parse(body));
      setTimeout(() => res.end(envelope(200, null)), 100);
    };
    const client = new AceStepClient(base, () => "standard");
    const fetchMock = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    vi.stubGlobal("fetch", fetchMock);
    await client.warmUp();
    await client.useDitModel("base");
    expect(seen).toEqual([
      { init_llm: true, lm_model_path: "standard" },
      { model: "base", slot: 1, init_llm: true, lm_model_path: "standard" },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says what went wrong: the engine's own error, no engine, and no answer within the limit", async () => {
    const client = new AceStepClient(base, () => "standard");
    answer = (_body, res) => res.end(envelope(500, "no memory"));
    await expect(client.warmUp()).rejects.toThrow("Engine warm-up failed: no memory");
    answer = (_body, res) => res.writeHead(502).end("bad");
    await expect(client.warmUp()).rejects.toThrow("Engine HTTP 502 on /v1/init: bad");
    answer = () => {};
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(new DOMException("too long", "TimeoutError")));
    await expect(client.warmUp()).rejects.toThrow("took too long to load its models");
    expect(timeout).toHaveBeenCalledWith(15 * 60_000);
    timeout.mockRestore();
    await new Promise((resolve) => server.close(resolve));
    await expect(client.warmUp()).rejects.toThrow("Engine unreachable on /v1/init");
  });
});
