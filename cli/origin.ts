/**
 * cli/origin.ts — is there a newer version of this copy, and can it be fetched?
 *
 * Asks the git address that the copy was installed from, and changes nothing in the
 * copy: what has to be looked at is fetched into a temporary folder, which goes again.
 * It runs only when a person asks for it (`wavesmith update`, with or without --check).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setupCommand, shellPath } from "./setup-command.ts";

export interface GitAnswer {
  code: number;
  stdout: string;
  stderr: string;
}

export type Git = (args: string[], env?: Record<string, string>) => GitAnswer;

export interface Version {
  commit: string;
  /** The day it was made, as 2026-12-27. Null when git can't say. */
  date: string | null;
}

export interface OriginAnswer {
  /** "cannot": this copy can't update itself. "no-answer": the question did not get through. */
  status: "current" | "newer" | "cannot" | "no-answer";
  current: Version | null;
  latest: Version | null;
  message: string;
}

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const names = (text: string) => text.split("\0").filter(Boolean);
/** git says the reason on a line of its own, and advice around it. */
const reason = (text: string) => lines(text).find((line) => /^(fatal|error):/.test(line)) ?? lines(text).at(-1) ?? "";

export function askOrigin(input: { git: Git; root: string; home: string; hasGitFolder: boolean }): OriginAnswer {
  const { git } = input;
  const read = (...args: string[]) => {
    const answer = git(args);
    return answer.code === 0 ? answer.stdout.trim() : null;
  };
  const cannot = (message: string, current: Version | null = null, latest: Version | null = null): OriginAnswer => ({
    status: "cannot", current, latest, message: `This copy can't update itself. ${message}`,
  });
  if (!input.hasGitFolder) {
    return cannot(
      "It has no .git folder, as when it was downloaded as a ZIP file. It still works as it is.\n" +
        "Fix: install Wavesmith again as in the README, into a new folder, and move data/ and .env there.",
    );
  }
  const commit = read("rev-parse", "--verify", "HEAD");
  if (!commit) return cannot(`git can't read it.\nFix: run the installer: ${setupCommand(input.root, input.home)}`);
  const current = { commit, date: read("show", "-s", "--format=%cs", commit) };
  const branch = read("symbolic-ref", "--short", "-q", "HEAD");
  const remote = branch && read("config", `branch.${branch}.remote`);
  const ref = branch && read("config", `branch.${branch}.merge`);
  const folder = shellPath(input.root, input.home);
  if (!remote || !ref) {
    return cannot(`It is not on a branch that gets updates.\nFix: cd ${folder} && git switch main, then: wavesmith update`, current);
  }

  const noAnswer = (said: string): OriginAnswer => ({
    status: "no-answer", current, latest: null,
    message: `Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection, then try again.\ngit said: ${reason(said) || "nothing"}`,
  });
  const listed = git(["ls-remote", "--exit-code", remote, ref]);
  const latestCommit = /^([0-9a-f]{40,64})\s/.exec(listed.stdout)?.[1];
  // 2: it answered, and has no such branch.
  if (listed.code === 2) return cannot(`The place it came from no longer has the branch ${branch}.\nFix: cd ${folder} && git switch main, then: wavesmith update`, current);
  if (listed.code !== 0 || !latestCommit) return noAnswer(listed.stderr);
  const upToDate: OriginAnswer = { status: "current", current, latest: current, message: "Wavesmith is up to date." };
  if (latestCommit === commit) return upToDate;
  // Known here and older: this copy has work of its own that was not sent anywhere.
  if (git(["merge-base", "--is-ancestor", latestCommit, commit]).code === 0) return upToDate;

  const objects = read("rev-parse", "--path-format=absolute", "--git-path", "objects");
  if (!objects) return cannot(`git can't read it.\nFix: run the installer: ${setupCommand(input.root, input.home)}`, current);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-check-"));
  try {
    const env = { GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) };
    // No tag, no note of the fetch and no remote branch is written into the copy.
    const fetched = git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--refmap=", remote, ref], env);
    if (fetched.code !== 0) return noAnswer(fetched.stderr);
    const latest = { commit: latestCommit, date: git(["show", "-s", "--format=%cs", latestCommit], env).stdout.trim() || null };
    if (git(["merge-base", "--is-ancestor", commit, latestCommit], env).code !== 0) {
      return cannot("It has commits of its own that the newest version does not have. They stay as they are.\nFix: bring the two together with git, or install Wavesmith again as in the README, into a new folder.", current, latest);
    }
    const incoming = new Set(names(git(["diff", "--name-only", "--no-renames", "-z", commit, latestCommit], env).stdout));
    const own = [
      ...names(git(["diff", "--name-only", "--no-renames", "-z", "HEAD"]).stdout),
      ...names(git(["ls-files", "--others", "--exclude-standard", "-z"]).stdout),
    ].filter((name) => incoming.has(name));
    if (own.length > 0) {
      const more = own.length > 3 ? ` and ${own.length - 3} more` : "";
      return cannot(
        `Files in its folder were changed, and the newest version changes them too: ${own.slice(0, 3).join(", ")}${more}. Your changes were left alone.\n` +
          `Fix: set them aside with: cd ${folder} && git stash -u, then: wavesmith update`,
        current,
        latest,
      );
    }
    return { status: "newer", current, latest, message: `A newer version is available${latest.date ? `, from ${latest.date}` : ""}.\nTo get it: wavesmith update` };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
