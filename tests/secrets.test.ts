/**
 * API-key storage tests: keys live in one owner-only file in the data folder,
 * fall back to the environment, and are only ever DESCRIBED to the browser.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteSecret, describeSecrets, getSecret, setSecret } from "@/lib/settings/secrets";

const file = () => path.join(process.env.DATA_DIR!, "secrets.json");

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(file(), { force: true });
});

describe("secrets file", () => {
  it("saves a key readable by the owner only", () => {
    setSecret("openai", "  sk-abcdefghijklmnop  ");
    expect(getSecret("openai")).toBe("sk-abcdefghijklmnop");
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
  });

  it("keeps other keys when one is replaced or removed", () => {
    setSecret("openai", "sk-aaaaaaaaaaaaaaaa");
    setSecret("elevenlabs", "el-bbbbbbbbbbbbbbbb");
    setSecret("openai", "sk-cccccccccccccccc");
    expect(getSecret("openai")).toBe("sk-cccccccccccccccc");
    deleteSecret("openai");
    expect(getSecret("openai")).toBeNull();
    expect(getSecret("elevenlabs")).toBe("el-bbbbbbbbbbbbbbbb");
  });

  it("falls back to the environment, and prefers a key saved in the app", () => {
    vi.stubEnv("XAI_API_KEY", "xai-from-environment-1234");
    expect(getSecret("xai")).toBe("xai-from-environment-1234");
    expect(describeSecrets().xai).toEqual({ set: true, source: "environment", hint: "…1234" });
    setSecret("xai", "xai-saved-in-the-app-9876");
    expect(getSecret("xai")).toBe("xai-saved-in-the-app-9876");
    expect(describeSecrets().xai).toEqual({ set: true, source: "app", hint: "…9876" });
  });

  it("describes keys without revealing them", () => {
    setSecret("gemini", "AIzaSyExampleExampleExample7777");
    const described = JSON.stringify(describeSecrets());
    expect(described).not.toContain("AIzaSyExample");
    expect(describeSecrets().gemini.hint).toBe("…7777");
    expect(describeSecrets().openrouter).toEqual({ set: false, source: null, hint: null });
  });

  it("treats a damaged file as no keys rather than failing", () => {
    fs.writeFileSync(file(), "{not json");
    expect(getSecret("openai")).toBeNull();
    setSecret("openai", "sk-dddddddddddddddd");
    expect(getSecret("openai")).toBe("sk-dddddddddddddddd");
  });
});
