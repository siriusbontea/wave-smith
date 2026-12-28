/**
 * lib/update/copy.ts — what is known about this copy without asking anybody: the version that
 * runs, where newer ones come from, and whether the last update is done. Server only.
 *
 * The rules are the ones of the `wavesmith` command (cli/), so the page and the command agree.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { headCommit, unfinished } from "@/cli/built-from";
import { readProcessIdentity } from "@/cli/identity";
import { hasKeptBuild } from "@/cli/kept-build";
import { lockIsHeld, updateLockDir } from "@/cli/lock";
import { originAddress, originPlace, type Git } from "@/cli/origin";
import { stateDirectory } from "@/cli/paths";
import { runProgram } from "@/cli/start-program";
import { readUpdateRecord, updateRecordPath, type UpdateRecord } from "@/cli/update-record";
import pkg from "@/package.json";
import { runningCommit } from "@/lib/setup/running-build";

const stateDir = () => stateDirectory({ env: process.env, home: os.homedir(), platform: process.platform });

const git: Git = (args) => {
  const ran = runProgram("git", args, { cwd: process.cwd(), encoding: "utf8", env: { ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" } });
  return { code: ran.status ?? 1, stdout: String(ran.stdout ?? ""), stderr: String(ran.stderr ?? "") };
};

function readText(file: string): string | null {
  try {
    return fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8");
  } catch {
    return null;
  }
}

/** The page asks every few seconds, and git takes a process each time. */
function remembered<T>(ms: number, look: () => T): () => T {
  let known: { at: number; value: T } | null = null;
  return () => {
    if (!known || Date.now() - known.at > ms) known = { at: Date.now(), value: look() };
    return known.value;
  };
}

export interface RunningVersion {
  number: string;
  /** The day of its last change, as 2026-12-27. Null when git can't say. */
  date: string | null;
  commit: string | null;
}

/** For as long as the process runs: an update starts another one. */
export const runningVersion = remembered<RunningVersion>(Infinity, () => {
  const commit = runningCommit() ?? headCommit({ git });
  const day = commit ? git(["show", "-s", "--format=%cs", commit]).stdout.trim() : "";
  return { number: pkg.version, date: day || null, commit };
});

/** Null when this copy has no place to ask. */
export const updatePlace = remembered(60_000, () => {
  const address = originAddress(git);
  return address === null ? null : originPlace(address);
});

/** Why the files that are here are not what runs. Only what is proven, because nobody asked. */
export const updateLeftOpen = remembered(5000, () => {
  const root = process.cwd();
  const build = path.join(/*turbopackIgnore: true*/ root, ".next", "BUILD_ID");
  return unfinished(
    {
      root,
      git,
      readText,
      modifiedAt: (file) => fs.statSync(/*turbopackIgnore: true*/ file, { throwIfNoEntry: false })?.mtimeMs ?? null,
      buildId: () => readText(build)?.trim() || null,
      buildPresent: () => fs.existsSync(/*turbopackIgnore: true*/ build),
      hasKeptBuild: () => hasKeptBuild(root),
    },
    true,
  );
});

/** The note of the last update, and whether that update is running now. */
export function lastUpdate(): { record: UpdateRecord | null; running: boolean } {
  const read = () => readUpdateRecord(readText(updateRecordPath(stateDir())));
  const record = read();
  const running = lockIsHeld(updateLockDir(stateDir()), readProcessIdentity);
  // It can have ended between the two looks. Then the note has been finished by now.
  return { record: record?.status === "running" && !running ? read() : record, running };
}
