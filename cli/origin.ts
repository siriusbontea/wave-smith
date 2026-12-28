/**
 * cli/origin.ts — is there a newer version of this copy, and can it be fetched?
 *
 * Asks the git address that the copy was installed from, and changes nothing in the
 * copy: what has to be looked at is fetched into a temporary folder, which goes again.
 * It runs only when a person asks for it: `wavesmith update`, with or without --check, a click in the
 * app, or the app's daily question, which is off until somebody turns it on (lib/update/daily.ts).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shellPath } from "./setup-command.ts";
import type { UpdateName } from "./update-names.ts";

export interface GitAnswer {
  code: number;
  stdout: string;
  stderr: string;
  /** It was ended, because it took longer than its limit. */
  late?: boolean;
}

/** How long it may take. */
const MINUTE = 60_000;
const ANSWER_LIMIT_MS = 2 * MINUTE;
/** What is new since this version is looked at before anything is stopped, and has to arrive for that. */
const LOOK_LIMIT_MS = 5 * MINUTE;

export type Git = (args: string[], env?: Record<string, string>, limitMs?: number) => GitAnswer;

export interface Version {
  commit: string;
  /** The day it was made, as 2026-12-27. Null when git can't say. */
  date: string | null;
}

export interface OriginAnswer {
  /**
   * "unfinished": the newest files are here, and the update to them is not done (cli/update.ts says so).
   * "cannot": this copy can't update itself. "no-answer": the question did not get through.
   */
  status: "current" | "newer" | "unfinished" | "cannot" | "no-answer";
  /** The same more exactly, for a program (update-names.ts). */
  name: UpdateName;
  current: Version | null;
  latest: Version | null;
  message: string;
}

/** The address that a copy asks, as git would use it. Contacts nothing. Null when the copy has none. */
export function originAddress(git: Git): string | null {
  const read = (...args: string[]) => {
    const answer = git(args);
    return answer.code === 0 ? answer.stdout.trim() : "";
  };
  const branch = read("symbolic-ref", "--short", "-q", "HEAD");
  const remote = branch && read("config", `branch.${branch}.remote`);
  return (remote && read("ls-remote", "--get-url", remote)) || null;
}

export interface Place {
  /** The name of the site. Null when the address does not say for certain which part of it that is. */
  name: string | null;
  /** On this computer. */
  local: boolean;
}

const THIS_COMPUTER = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/;
/** A whole name with a dot. A short one can be a name of the person's own, from the settings of ssh. */
const SITE = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$|^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Where that is, in one word. The rest of an address can hold a password, and one that is not
 * written as it should be, such as a password with a "/" in it, can have it where the site should
 * be. So everything has to be in its place: at most one "@", right before the site, and nothing odd after it.
 */
export function originPlace(address: string): Place {
  if (/^file:/i.test(address) || /^(\/|\.\.?(\/|$)|~)/.test(address)) return { name: "a folder on this computer", local: true };
  const host =
    /^(?:https?|git|ssh):\/\/(?:[^/?#@\s\\]*@)?([^/?#@:\s\\[\]]+|\[::1\])(?::\d{1,5})?(?:\/[^@?#\s\\]*)?$/i.exec(address)?.[1] ??
    // git@github.com:name/copy.git has no scheme.
    /^(?:[a-z0-9._-]+@)?([^/?#@:\s\\[\]]+):(?!\/\/)[^@?#:\s\\]+$/i.exec(address)?.[1];
  const name = host?.toLowerCase() ?? "";
  if (THIS_COMPUTER.test(name)) return { name, local: true };
  return { name: SITE.test(name) ? name : null, local: false };
}

/** Takes the name and the password out of every address in a text. A quote mark can be a part of a password. */
export const withoutLogins = (text: string) => text.replace(/([a-z][a-z0-9+.-]*:\/\/)\S*@/gi, "$1");

/** The address in a piece of text, without the quote marks and the dots that stand after it there. */
const bare = (url: string) => url.replace(/['":,.;)]+$/, "");

/**
 * For what git prints: of an address, only the site is left. Null when it is not certain which part that
 * is. git can then have taken a part of a password for it ("Could not resolve host: ..."), so its words
 * are not shown at all.
 */
export function hideAddress(git: Git): ((text: string) => string) | null {
  const address = originAddress(git);
  const name = address === null ? "" : originPlace(address).name;
  if (name === null) return null;
  return (text) =>
    text
      .replace(/(?!file:)\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (url) => `${originPlace(bare(url)).name ?? "(an address)"}${url.slice(bare(url).length)}`)
      .replace(/(['"(]?)[^\s/]+@(?=\S)/g, "$1");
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
  const cannot = (name: UpdateName, message: string, current: Version | null = null, latest: Version | null = null): OriginAnswer => ({
    status: "cannot", name, current, latest, message: `This copy can't update itself. ${message}`,
  });
  const anew = "install Wavesmith again as in the README, into a new folder. Your songs are in the folder data/ and your settings in the file .env: move both there.";
  if (!input.hasGitFolder) {
    return cannot(
      "cannot-no-git",
      "It has no .git folder, as when it was downloaded as a ZIP file. It still works as it is.\n" +
        `Fix: ${anew}`,
    );
  }
  const commit = read("rev-parse", "--verify", "HEAD");
  if (!commit) return cannot("cannot-unreadable", `git can't read it.\nFix: ${anew}`);
  const current = { commit, date: read("show", "-s", "--format=%cs", commit) };
  const branch = read("symbolic-ref", "--short", "-q", "HEAD");
  const remote = branch && read("config", `branch.${branch}.remote`);
  const ref = branch && read("config", `branch.${branch}.merge`);
  const folder = shellPath(input.root, input.home);
  if (!remote || !ref) {
    return cannot("cannot-no-branch", `It is not on a branch that gets updates.\nFix: cd ${folder} && git switch main, then: wavesmith update`, current);
  }

  const noAnswer = ({ stderr, late }: GitAnswer, limitMs: number): OriginAnswer => {
    if (late) {
      return {
        status: "no-answer", name: "no-answer-in-time", current, latest: null,
        message: `Wavesmith asked whether there is a newer version, and got no answer within ${limitMs / MINUTE} minutes. So it stopped asking.\nFix: check the internet connection, then try again.`,
      };
    }
    const said = hideAddress(git)?.(reason(stderr));
    return {
      status: "no-answer", name: "no-answer", current, latest: null,
      message: `Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection, then try again.${said ? `\ngit said: ${said}` : ""}`,
    };
  };
  const listed = git(["ls-remote", "--exit-code", remote, ref], {}, ANSWER_LIMIT_MS);
  const latestCommit = /^([0-9a-f]{40,64})\s/.exec(listed.stdout)?.[1];
  // 2: it answered, and has no such branch.
  if (listed.code === 2) return cannot("cannot-branch-gone", `The place it came from no longer has the branch ${branch}.\nFix: cd ${folder} && git switch main, then: wavesmith update`, current);
  if (listed.code !== 0 || !latestCommit) return noAnswer(listed, ANSWER_LIMIT_MS);
  const upToDate: OriginAnswer = { status: "current", name: "up-to-date", current, latest: current, message: "Wavesmith is up to date." };
  if (latestCommit === commit) return upToDate;
  // Known here and older: this copy has work of its own that was not sent anywhere.
  if (git(["merge-base", "--is-ancestor", latestCommit, commit]).code === 0) return upToDate;

  const objects = read("rev-parse", "--path-format=absolute", "--git-path", "objects");
  if (!objects) return cannot("cannot-unreadable", `git can't read it.\nFix: ${anew}`, current);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-check-"));
  try {
    const env = { GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) };
    // No tag, no note of the fetch and no remote branch is written into the copy.
    const fetched = git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--refmap=", remote, ref], env, LOOK_LIMIT_MS);
    if (fetched.code !== 0) return noAnswer(fetched, LOOK_LIMIT_MS);
    const latest = { commit: latestCommit, date: git(["show", "-s", "--format=%cs", latestCommit], env).stdout.trim() || null };
    if (git(["merge-base", "--is-ancestor", commit, latestCommit], env).code !== 0) {
      return cannot("cannot-own-commits", `It has commits of its own that the newest version does not have. They stay as they are.\nFix: bring the two together with git, or ${anew}`, current, latest);
    }
    const incoming = new Set(names(git(["diff", "--name-only", "--no-renames", "-z", commit, latestCommit], env).stdout));
    const own = [
      ...names(git(["diff", "--name-only", "--no-renames", "-z", "HEAD"]).stdout),
      ...names(git(["ls-files", "--others", "--exclude-standard", "-z"]).stdout),
    ].filter((name) => incoming.has(name));
    if (own.length > 0) {
      const more = own.length > 3 ? ` and ${own.length - 3} more` : "";
      return cannot(
        "cannot-changed-files",
        `Files in its folder were changed, and the newest version changes them too: ${own.slice(0, 3).join(", ")}${more}. Your changes were left alone.\n` +
          `Fix: set them aside with: cd ${folder} && git stash -u, then: wavesmith update`,
        current,
        latest,
      );
    }
    return { status: "newer", name: "newer", current, latest, message: `A newer version is available${latest.date ? `, from ${latest.date}` : ""}.\nTo get it: wavesmith update` };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
