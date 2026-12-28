/**
 * cli/built-from.ts — which version of the files the build on the disk was made from.
 *
 * `wavesmith update`, `wavesmith start` and the installer leave a note in the build. One that
 * was made another way, as by the command before this one, has none. Then the times tell:
 * git keeps when each version came into this folder, and the build has a time of its own.
 */
import type { CliIo } from "./io.ts";
import type { UpdateName } from "./update-names.ts";

/** It goes with the build: the next one clears its folder first. The id says which build it is about. */
const NOTE = ".next/WAVESMITH_BUILT_FROM";
const UNSURE = "packages unsure";

export interface BuiltFrom {
  /**
   * "current": from the files that are here, with their packages. "older": from other files.
   * "unknown": neither is proven. "none": there is no build.
   */
  status: "current" | "older" | "unknown" | "none";
  /** The commit it was made from, when that is known. */
  commit: string | null;
}

export type Look = Pick<CliIo, "root" | "git" | "readText" | "modifiedAt" | "buildId" | "buildPresent">;

export function headCommit(io: Pick<CliIo, "git">): string | null {
  const answer = io.git(["rev-parse", "--verify", "HEAD"]);
  return answer.code === 0 ? answer.stdout.trim() || null : null;
}

/** What the note says, when it is about the build that is there. `commit` is null when it was not known. */
export function buildNote(io: Pick<CliIo, "root" | "readText" | "buildId">): { commit: string | null; unsure: boolean } | null {
  const [commit = "", build, packages] = (io.readText(`${io.root}/${NOTE}`) ?? "").split("\n");
  if (!build || build !== io.buildId()) return null;
  return { commit: /^[0-9a-f]{40,64}$/.test(commit) ? commit : null, unsure: packages === UNSURE };
}

export function builtFrom(io: Look): BuiltFrom {
  if (!io.buildPresent()) return { status: "none", commit: null };
  const head = headCommit(io);
  const note = buildNote(io);
  if (note) {
    const { commit, unsure } = note;
    if (!commit) return { status: "unknown", commit: null };
    if (!head) return { status: "unknown", commit };
    return { status: commit !== head ? "older" : unsure ? "unknown" : "current", commit };
  }
  const built = (io.modifiedAt(`${io.root}/.next/BUILD_ID`) ?? 0) / 1000;
  return head && built > 0 ? byTime(io, head, built) : { status: "unknown", commit: null };
}

/** `built` in seconds. git keeps whole ones, so what happened within the same second proves nothing. */
function byTime(io: Look, head: string, built: number): BuiltFrom {
  // Newest first: "<commit> HEAD@{<seconds>}". Every pull, reset, switch and commit is in it.
  const moves = [...io.git(["log", "-g", "--date=unix", "--format=%H %gd", "HEAD"]).stdout.matchAll(/^([0-9a-f]{40,64}) \S*@\{(\d+)\}$/gm)].map(
    ([, commit = "", at]) => ({ commit, at: Number(at) }),
  );
  const last = moves.findIndex(({ at }) => at + 1 <= built);
  const then = moves[last]?.commit;
  if (!then) return { status: "unknown", commit: null };
  const later = moves.slice(0, last);
  if (later.every(({ commit }) => commit === then)) return { status: "current", commit: head };
  if (later.some(({ at }) => at <= built)) return { status: "unknown", commit: null };
  // There and back: the files are the same again, and the packages may not be.
  return { status: then === head ? "unknown" : "older", commit: then };
}

type Write = Look & Pick<CliIo, "replaceText">;

function write(io: Write, commit: string | null, sure: boolean): void {
  const build = io.buildPresent() ? io.buildId() : null;
  if (build) io.replaceText(`${io.root}/${NOTE}`, `${commit ?? "unknown"}\n${build}\n${sure ? "" : `${UNSURE}\n`}`);
}

/** After a build. `packages`: they are certain to be the ones of these files. */
export function noteBuild(io: Write, packages: boolean): void {
  const commit = headCommit(io);
  if (commit) write(io, commit, packages);
}

export type Unfinished = Extract<UpdateName, `unfinished-${string}`>;

/**
 * Why the files that are here are not what runs from them, or null when nothing speaks against it.
 * `sure` leaves out what is only not proven, for a place that has nobody's question to answer.
 */
export function unfinished(io: Look & Pick<CliIo, "hasKeptBuild">, sure = false): Unfinished | null {
  if (io.hasKeptBuild()) return "unfinished-update";
  const { status } = builtFrom(io);
  if (status === "current" || (sure && status !== "older")) return null;
  return status === "unknown" ? "unfinished-unsure" : "unfinished-build";
}

export const UNFINISHED: Record<Unfinished, string> = {
  "unfinished-update": "The last update did not finish.",
  "unfinished-unsure": "The newest files are here, but it is not certain that the last update or install finished.",
  "unfinished-build": "The newest files are here, but Wavesmith was not built from them yet.",
};

/** Before the packages change without the build: until the next build, nothing says that the two fit. */
export function notePackagesChange(io: Write): void {
  write(io, builtFrom(io).commit, false);
}

/** pnpm leaves a copy of its list when it has installed everything on it. */
export function packagesFit(io: Pick<CliIo, "root" | "readText">): boolean {
  const wanted = io.readText(`${io.root}/pnpm-lock.yaml`);
  return wanted !== null && wanted === io.readText(`${io.root}/node_modules/.pnpm/lock.yaml`);
}
