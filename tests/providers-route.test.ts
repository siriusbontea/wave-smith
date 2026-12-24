/**
 * Route tests for the provider settings, key storage, writing helpers and the
 * setup screen's endpoints (direct invocation, MOCK_ENGINE=1, no network).
 * The recurring check: an API key goes in and never comes back out.
 */
import { describe, expect, it } from "vitest";
import { POST as assistPOST } from "@/app/api/assist/route";
import { GET as providersGET, PATCH as providersPATCH } from "@/app/api/providers/route";
import { DELETE as secretsDELETE, PUT as secretsPUT } from "@/app/api/providers/secrets/route";
import { POST as testPOST } from "@/app/api/providers/test/route";
import { GET as engineModelGET, POST as engineModelPOST } from "@/app/api/setup/engine-model/route";
import { GET as writerModelGET, POST as writerModelPOST } from "@/app/api/setup/writer-model/route";
import { GET as systemGET } from "@/app/api/system/route";
import { getAppSettings } from "@/lib/settings/app";

function req(url: string, method: string, body?: unknown): Request {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

describe("/api/providers", () => {
  it("starts local for both words and music", async () => {
    const res = await providersGET(req("/api/providers", "GET"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      settings: { lyricsProvider: string; musicProvider: string };
      mockEngine: boolean;
    };
    expect(body.settings.lyricsProvider).toBe("local");
    expect(body.settings.musicProvider).toBe("local");
    expect(body.mockEngine).toBe(true);
  });

  it("saves a choice and returns the new settings", async () => {
    const res = await providersPATCH(req("/api/providers", "PATCH", { lyricsProvider: "off" }));
    expect(res.status).toBe(200);
    expect(getAppSettings().lyricsProvider).toBe("off");
    await providersPATCH(req("/api/providers", "PATCH", { lyricsProvider: "local" }));
    expect(getAppSettings().lyricsProvider).toBe("local");
  });

  it("forgets the chosen model when the service changes", async () => {
    await providersPATCH(req("/api/providers", "PATCH", { lyricsApiPreset: "openai", lyricsApiModel: "some-model" }));
    expect(getAppSettings().lyricsApiModel).toBe("some-model");
    await providersPATCH(req("/api/providers", "PATCH", { lyricsApiPreset: "gemini" }));
    expect(getAppSettings().lyricsApiModel).toBe("");
  });

  it("rejects unknown fields, unknown providers and odd model names", async () => {
    for (const body of [
      { nope: 1 },
      { lyricsProvider: "somewhere-else" },
      { musicProvider: "suno" },
      { lyricsApiModel: "bad model; rm -rf" },
    ]) {
      expect((await providersPATCH(req("/api/providers", "PATCH", body))).status).toBe(400);
    }
    expect((await providersPATCH(req("/api/providers", "PATCH", "{oops"))).status).toBe(400);
  });
});

describe("/api/providers/secrets", () => {
  const KEY = "sk-test-key-do-not-leak-4242";

  it("stores a key, reports only that one is set, and removes it again", async () => {
    expect((await secretsPUT(req("/api/providers/secrets", "PUT", { name: "openai", value: KEY }))).status).toBe(200);

    const after = await providersGET(req("/api/providers", "GET"));
    const text = await after.text();
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("do-not-leak");
    const body = JSON.parse(text) as { secrets: Record<string, { set: boolean; hint: string | null }> };
    expect(body.secrets.openai).toMatchObject({ set: true, hint: "…4242" });

    expect((await secretsDELETE(req("/api/providers/secrets", "DELETE", { name: "openai" }))).status).toBe(200);
    const gone = (await (await providersGET(req("/api/providers", "GET"))).json()) as {
      secrets: Record<string, { set: boolean }>;
    };
    expect(gone.secrets.openai!.set).toBe(false);
  });

  it("rejects unknown services, short values and values with spaces", async () => {
    for (const body of [
      { name: "suno", value: KEY },
      { name: "openai", value: "short" },
      { name: "openai", value: "has spaces in the middle" },
      { name: "openai", value: KEY, extra: true },
    ]) {
      expect((await secretsPUT(req("/api/providers/secrets", "PUT", body))).status).toBe(400);
    }
  });
});

describe("/api/assist and /api/providers/test (demo writer)", () => {
  it("improves a description", async () => {
    const res = await assistPOST(req("/api/assist", "POST", { task: "polish", idea: "sad robot song" }));
    expect(res.status).toBe(200);
    const { description } = (await res.json()) as { description: string };
    expect(description).toContain("sad robot song");
    expect(description.length).toBeGreaterThan("sad robot song".length);
  });

  it("suggests five titles", async () => {
    const res = await assistPOST(req("/api/assist", "POST", { task: "titles", prompt: "night drive synthwave" }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { titles: string[] }).titles).toHaveLength(5);
  });

  it("rejects unknown tasks and extra fields", async () => {
    expect((await assistPOST(req("/api/assist", "POST", { task: "essay", idea: "x" }))).status).toBe(400);
    expect((await assistPOST(req("/api/assist", "POST", { task: "polish", idea: "x", more: 1 }))).status).toBe(400);
    expect((await assistPOST(req("/api/assist", "POST", { task: "polish", idea: "" }))).status).toBe(400);
  });

  it("the writer test reports a sample and how long it took", async () => {
    const res = await testPOST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; sample: string; seconds: number };
    expect(body.ok).toBe(true);
    expect(body.sample).toBeTruthy();
    expect(body.seconds).toBeGreaterThanOrEqual(0);
  });
});

describe("/api/system", () => {
  it("describes this computer and recommends models that exist in the lists", async () => {
    const res = await systemGET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      memoryGb: number;
      cores: number;
      gpu: { kind: string; usableGb: number };
      engine: { tier: { tier: string; recommendedLm: string | null } };
      writer: { model: { tag: string } };
      writerModels: Array<{ tag: string }>;
      engineLmModels: Array<{ name: string }>;
    };
    expect(body.memoryGb).toBeGreaterThan(0);
    expect(body.cores).toBeGreaterThan(0);
    expect(["apple", "nvidia", "none"]).toContain(body.gpu.kind);
    expect(body.writerModels.map((m) => m.tag)).toContain(body.writer.model.tag);
    if (body.engine.tier.recommendedLm) {
      expect(body.engineLmModels.map((m) => m.name)).toContain(body.engine.tier.recommendedLm);
    }
  });
});

describe("/api/setup downloads", () => {
  it("only accepts things that look like model names", async () => {
    for (const model of ["", "../../etc/passwd", "a b", "x;rm -rf ~", "a".repeat(200)]) {
      expect((await writerModelPOST(req("/api/setup/writer-model", "POST", { model }))).status).toBe(400);
    }
    expect((await writerModelGET(req("/api/setup/writer-model?model=..%2Fx", "GET"))).status).toBe(400);
  });

  it("never starts a download in demo mode", async () => {
    const res = await writerModelPOST(req("/api/setup/writer-model", "POST", { model: "dolphin3:8b" }));
    expect(res.status).toBe(409);
  });

  it("reports an idle download for a model nobody asked for", async () => {
    const res = await writerModelGET(req("/api/setup/writer-model?model=dolphin3:8b", "GET"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { state: string }).state).toBe("idle");
  });

  it("only offers the three planning models the engine publishes, and none in demo mode", async () => {
    expect((await engineModelPOST(req("/api/setup/engine-model", "POST", { model: "evil-model" }))).status).toBe(400);
    expect((await engineModelGET(req("/api/setup/engine-model?model=evil-model", "GET"))).status).toBe(400);
    expect(
      (await engineModelPOST(req("/api/setup/engine-model", "POST", { model: "acestep-5Hz-lm-0.6B" }))).status,
    ).toBe(409);
  });
});
