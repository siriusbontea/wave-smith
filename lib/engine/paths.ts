/**
 * lib/engine/paths.ts — every path inside the engine folder is built here.
 *
 * The engine (a Python environment and its models) sits inside the project
 * folder. A path the bundler cannot resolve makes it search the project for
 * matches, and in engine/.venv it meets a link that points outside and stops
 * the build. `turbopackIgnore` keeps it out.
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";

export function enginePath(...parts: string[]): string {
  return path.resolve(/*turbopackIgnore: true*/ env.ENGINE_DIR, ...parts);
}

/** Installed means its Python environment exists, as in scripts/start.sh. */
export function engineInstalled(): boolean {
  return fs.existsSync(/*turbopackIgnore: true*/ enginePath(".venv"));
}
