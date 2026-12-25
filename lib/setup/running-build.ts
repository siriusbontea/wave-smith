/**
 * lib/setup/running-build.ts — which build this process serves. Server only.
 *
 * An update replaces .next/ under a running copy, whose pages then ask for files that
 * are gone. So the build is noted once, when the process starts (instrumentation.ts),
 * and /api/health tells it to the `wavesmith` command, which compares it with the
 * build on the disk (cli/running-copy.ts). It is kept on globalThis, because Next
 * loads instrumentation and routes as separate copies of a module.
 */
import fs from "node:fs";
import path from "node:path";

const holder = globalThis as typeof globalThis & { __wavesmithBuild?: string | null };

export function noteRunningBuild(): void {
  if (process.env.NODE_ENV !== "production") return; // `pnpm dev` does not serve .next/BUILD_ID
  try {
    holder.__wavesmithBuild = fs.readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || null;
  } catch {
    holder.__wavesmithBuild = null;
  }
}

export function runningBuild(): string | null {
  return holder.__wavesmithBuild ?? null;
}
