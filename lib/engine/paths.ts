/**
 * lib/engine/paths.ts — every path inside the engine folder is built here.
 *
 * The engine (a Python environment and its models) sits inside the project
 * folder. A path the bundler cannot resolve makes it search the project for
 * matches, and in engine/.venv it meets a link that points outside and stops
 * the build. `turbopackIgnore` keeps it out.
 */
import path from "node:path";
import { engineIsInstalled } from "@/cli/engine-installed";
import { env } from "@/lib/env";

export function enginePath(...parts: string[]): string {
  return path.resolve(/*turbopackIgnore: true*/ env.ENGINE_DIR, ...parts);
}

/** The same rule as in the wavesmith command. */
export function engineInstalled(): boolean {
  return engineIsInstalled(enginePath());
}
