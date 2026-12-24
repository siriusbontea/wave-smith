/**
 * Setup progress: a running download becomes the screen, and a bad file does not.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/setup/route";
import { env } from "@/lib/env";
import { formatEta, interpretSetup, setupBlocksStudio, setupNextStep } from "@/lib/setup/progress";
import { readSetupStatus, STALE_AFTER_MS } from "@/lib/setup/status";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("setup progress", () => {
  it("reads a running download and an estimate", () => {
    const view = interpretSetup(
      JSON.stringify({
        running: true,
        phase: "weights",
        percent: 42,
        etaSeconds: 600,
        message: "Downloading the music models",
      }),
    );
    expect(view.running).toBe(true);
    expect(view.percent).toBe(42);
    expect(formatEta(view.etaSeconds)).toBe("About 10 minutes left");
    expect(formatEta(20)).toBe("Less than a minute left");
    expect(formatEta(null)).toBeNull();
  });

  it("ignores a missing or broken file", () => {
    expect(interpretSetup(null).running).toBe(false);
    expect(interpretSetup("{").running).toBe(false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-"));
    expect(readSetupStatus(dir).running).toBe(false);
    fs.writeFileSync(
      path.join(dir, "setup-progress.json"),
      JSON.stringify({ running: true, phase: "weights", percent: 10, etaSeconds: 90, message: "Downloading" }),
    );
    expect(readSetupStatus(dir).percent).toBe(10);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps a failed or stopped setup on screen, with a next step, and strips extra fields", () => {
    const failed = interpretSetup(
      JSON.stringify({
        running: false,
        phase: "failed",
        message: "Setup stopped before it finished.",
        token: "secret",
        path: "/tmp/x",
      }),
    );
    expect(setupBlocksStudio(failed)).toBe(true);
    expect(setupNextStep(failed)).toMatch(/run the installer again/);
    expect(setupNextStep(failed)).toMatch(/songs stay/);
    expect(JSON.stringify(failed)).not.toMatch(/secret/);
    const stopped = interpretSetup(
      JSON.stringify({ running: false, phase: "stopped", message: "Setup stopped before it finished." }),
    );
    expect(setupBlocksStudio(stopped)).toBe(true);
    expect(setupNextStep(stopped)).toMatch(/installer/);
    const done = interpretSetup(JSON.stringify({ running: false, phase: "done", percent: 100, message: "Setup finished" }));
    expect(setupBlocksStudio(done)).toBe(false);
    expect(setupNextStep(done)).toBeNull();
    expect(setupBlocksStudio(interpretSetup(JSON.stringify({ running: true, phase: "weights", message: "Downloading" })))).toBe(
      true,
    );
  });
});

describe("a stale setup record", () => {
  const file = path.join(env.dataDir, "setup-progress.json");
  const write = (msAgo: number) => {
    fs.writeFileSync(file, JSON.stringify({ running: true, phase: "weights", percent: 40, message: "Downloading" }));
    fs.utimesSync(file, new Date(), new Date(Date.now() - msAgo));
  };
  const longUp = () => vi.spyOn(os, "uptime").mockReturnValue(30 * 24 * 3600);
  const minute = 60_000;

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(file, { force: true });
  });

  it("stale when written far ahead of the clock, but not a little ahead", () => {
    longUp();
    write(-(STALE_AFTER_MS + minute));
    expect(readSetupStatus(env.dataDir)).toMatchObject({ running: false, phase: "stopped", percent: null });
    write(-(STALE_AFTER_MS - minute));
    expect(readSetupStatus(env.dataDir)).toMatchObject({ running: true, percent: 40 });
  });

  it("stale records reach the browser as stopped through GET /api/setup", async () => {
    const uptime = longUp();
    const answer = async () => (await GET().json()) as { running: boolean; phase: string; message: string };
    write(minute);
    expect(await answer()).toMatchObject({ running: true, phase: "weights" });
    const stopped = { running: false, phase: "stopped", message: "Setup stopped before it finished." };
    write(STALE_AFTER_MS + minute);
    expect(await answer()).toMatchObject(stopped);
    write(-(STALE_AFTER_MS + minute));
    expect(await answer()).toMatchObject(stopped);
    write(10 * minute);
    uptime.mockReturnValue(120);
    expect(await answer()).toMatchObject(stopped);
  });
});
