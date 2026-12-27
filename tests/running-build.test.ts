/** The app says which build it started from, to this computer only. The command compares it with the disk. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { GATEWAY_SECRET_HEADER, PEER_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";
import { noteRunningBuild } from "@/lib/setup/running-build";
import { isOutdated, readRunningApp } from "../cli/running-copy.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const health = async (headers: Record<string, string>) =>
  (await (await GET(new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000", ...headers } }))).json()) as Record<string, unknown>;

it("health keeps the build that the process started from when the one on the disk changes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-build-"));
  const file = path.join(root, ".next", "BUILD_ID");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "first");
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.stubEnv("NODE_ENV", "production");
  noteRunningBuild();
  cwd.mockRestore();
  fs.writeFileSync(file, "second");
  const mac = await health({ [PEER_HEADER]: "127.0.0.1" });
  expect(mac.build).toBe("first");
  const app = readRunningApp(mac)!;
  expect([isOutdated(app, "first"), isOutdated(app, "second"), isOutdated(app, null)]).toEqual([false, true, true]);
  // Not the phone's business.
  expect(await health({ [GATEWAY_SECRET_HEADER]: gatewaySecret() })).not.toHaveProperty("build");
  fs.rmSync(root, { recursive: true });
});
