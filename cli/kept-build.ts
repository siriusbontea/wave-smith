/**
 * cli/kept-build.ts — the build that works, set aside while an update makes the next one.
 * Moving a folder within a disk is one step, so there is never half a build in either place.
 */
import fs from "node:fs";
import path from "node:path";

const BUILD = ".next";
/** In .gitignore too: it must not look like a file that the person added. */
export const KEPT_BUILD = ".next-before-update";

/** In the kept build: the commit to go back to with it. Both leave together, so no later note can lose it. */
const COMMIT = "WAVESMITH_COMMIT";

const isBuild = (folder: string) => fs.existsSync(path.join(folder, "BUILD_ID"));

export function hasKeptBuild(root: string): boolean {
  return isBuild(path.join(root, KEPT_BUILD));
}

/** The commit that the kept build belongs to. Null when there is none. */
export function keptCommit(root: string): string | null {
  if (!hasKeptBuild(root)) return null;
  try {
    const commit = fs.readFileSync(path.join(root, KEPT_BUILD, COMMIT), "utf8").trim();
    return /^[0-9a-f]{40,64}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

/** False when there was no whole build to set aside. When it throws, the build is still in its place. */
export function keepBuild(root: string, commit: string): boolean {
  const build = path.join(root, BUILD);
  if (!isBuild(build)) return false;
  dropKeptBuild(root);
  fs.writeFileSync(path.join(build, COMMIT), `${commit}\n`);
  fs.renameSync(build, path.join(root, KEPT_BUILD));
  return true;
}

/** Without a kept build, what the failed one left goes, so that the next start builds. */
export function putBuildBack(root: string): void {
  const build = path.join(root, BUILD);
  fs.rmSync(build, { recursive: true, force: true });
  if (!hasKeptBuild(root)) return;
  fs.renameSync(path.join(root, KEPT_BUILD), build);
  fs.rmSync(path.join(build, COMMIT), { force: true });
}

export function dropKeptBuild(root: string): void {
  fs.rmSync(path.join(root, KEPT_BUILD), { recursive: true, force: true });
}
