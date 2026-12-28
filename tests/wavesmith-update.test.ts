/**
 * wavesmith update: what is newer, going back after a failed step, the menu bar app, and the note it leaves.
 * git is real, with a repository in a temporary folder as the origin. No network, no pnpm and no build.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtFrom, noteBuild, notePackagesChange, packagesFit } from "../cli/built-from.ts";
import { readProcessIdentity } from "../cli/identity.ts";
import type { CliIo } from "../cli/io.ts";
import * as kept from "../cli/kept-build.ts";
import { lockDir, lockIsHeld, updateLockDir } from "../cli/lock.ts";
import { hideAddress, originAddress, originPlace, withoutLogins } from "../cli/origin.ts";
import { serializePid } from "../cli/pid.ts";
import { updateCommands } from "../cli/plans.ts";
import { realIo } from "../cli/real-io.ts";
import { run } from "../cli/run.ts";
import { cleanEnv, refreshMenuBar } from "../cli/update.ts";
import { readUpdateRecord, updateRecordPath } from "../cli/update-record.ts";
import { fakeIo } from "./fake-cli-io";

let dir = "";
let root = "";
let origin = "";

// A commit starts git's housekeeping in the background, which would change files while a test compares them.
// It is off for the commands of the tests only: what Wavesmith runs is still seen.
function git(folder: string, ...args: string[]): string {
  const ran = spawnSync("git", ["-c", "maintenance.auto=false", "-c", "user.name=ada", "-c", "user.email=ada@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: folder, encoding: "utf8" });
  if (ran.status !== 0) throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
  return ran.stdout.trim();
}

/** A new version at the origin. */
function publish(files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(origin, name), text);
  git(origin, "add", "-A");
  git(origin, "commit", "--allow-empty", "-qm", "next");
  return git(origin, "rev-parse", "HEAD");
}

const here = (name: string) => path.join(root, name);
const read = (name: string) => fs.readFileSync(here(name), "utf8");
const head = () => git(root, "rev-parse", "HEAD");

const seconds = () => Math.floor(Date.now() / 1000);
/** A build as the command before this one leaves it: with no note of its commit. */
function buildAt(id: string, at: number) {
  fs.mkdirSync(here(".next"), { recursive: true });
  fs.writeFileSync(here(".next/BUILD_ID"), id);
  fs.utimesSync(here(".next/BUILD_ID"), at, at);
}

beforeEach(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws update: ")));
  origin = path.join(dir, "origin");
  root = path.join(dir, "Wavesmith");
  fs.mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  publish({ "app.txt": "one\n", "other.txt": "one\n", ".gitignore": "/.next/\n/.next-before-update/\n" });
  // git notes when a version came into the folder. The clone was two hours ago, and the build one hour.
  vi.stubEnv("GIT_COMMITTER_DATE", `${seconds() - 7200} +0000`);
  git(dir, "clone", "-q", origin, root);
  vi.stubEnv("GIT_COMMITTER_DATE", undefined);
  buildAt("build-one", seconds() - 3600);
  vi.stubEnv("WAVESMITH_ROOT", root);
  vi.stubEnv("WAVESMITH_STATE_DIR", path.join(dir, "state"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** This copy with its real git and its real files, and a Wavesmith that is running. `fails` names the step that does not work. */
function copy({ fails = "", running = true, ...more }: { fails?: string; running?: boolean } & Partial<CliIo> = {}) {
  let alive = running;
  const events: string[] = [];
  const real = realIo();
  const io = fakeIo({
    env: { PORT: "3000", MOCK_ENGINE: "1" },
    root,
    home: dir,
    git: real.git,
    exists: (file) => fs.existsSync(file),
    buildPresent: real.buildPresent,
    buildId: real.buildId,
    modifiedAt: real.modifiedAt,
    hasKeptBuild: () => kept.hasKeptBuild(root),
    keptCommit: () => kept.keptCommit(root),
    keepBuild: (commit) => kept.keepBuild(root, commit),
    putBuildBack: () => kept.putBuildBack(root),
    dropKeptBuild: () => kept.dropKeptBuild(root),
    listenAddresses: () => (alive ? ["127.0.0.1"] : []),
    processIdentity: (pid) => (alive && pid === 7 ? { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" } : null),
    signal: () => {
      alive = false;
      events.push("stopped");
    },
    spawnSupervisor: () => {
      alive = true;
      events.push(`started ${fs.existsSync(here(".next/BUILD_ID")) ? read(".next/BUILD_ID") : "nothing"} at ${read("app.txt").trim()}`);
      return 7;
    },
    waitUntilAnswering: async () => fails !== "start" || read("app.txt") === "one\n",
    ...more,
  });
  // What is in the copy is real. The state folder is not.
  const inCopy = (file: string) => file.startsWith(`${root}/`);
  if (!more.readText) io.readText = (file) => (inCopy(file) ? real.readText(file) : (io.written[file] ?? null));
  const keepText = io.replaceText;
  io.replaceText = (file, text) => (inCopy(file) ? real : { replaceText: keepText }).replaceText(file, text);
  const file = `${io.stateDir}/wavesmith.pid`;
  if (running) io.written[file] = record;
  const spawn = io.spawnSupervisor;
  io.spawnSupervisor = (extra) => {
    io.written[file] = record;
    return spawn(extra);
  };
  io.step = async (command, args) => {
    io.execs.push([command, ...args]);
    if (command === "git") return { code: spawnSync("git", args, { cwd: root, stdio: "ignore" }).status ?? 1 };
    if (args.includes("build")) {
      fs.mkdirSync(here(".next"));
      fs.writeFileSync(here(".next/half"), "");
      if (fails !== "build") fs.writeFileSync(here(".next/BUILD_ID"), "build-two");
    }
    // The packages of the version before can always be installed.
    return { code: fails !== "" && args.includes(fails) && read("app.txt") !== "one\n" ? 1 : 0 };
  };
  return { io, events, note: () => readUpdateRecord(io.written[updateRecordPath(io.stateDir)] ?? null) };
}

const record = serializePid({ supervisorPid: 7, enginePid: null, appPid: null, port: 3000, startedAt: "sup", engineStartedAt: null, appStartedAt: null });

/** Every file of the copy with its text and time, .git included. */
function everything(): string[] {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => `${file} ${fs.statSync(file).mtimeMs} ${fs.readFileSync(file).toString("base64")}`)
    .sort();
}

describe("wavesmith update --check", () => {
  const check = async (io = copy().io) => {
    const before = everything();
    const code = await run(["update", "--check", "--json"], io);
    expect(everything()).toEqual(before);
    const answer = JSON.parse(io.out);
    io.out = "";
    expect(await run(["update", "--check"], io)).toBe(code);
    expect(io.out + io.err).toBe(`${answer.message}\n`);
    expect([io.execs, io.spawned, io.written[updateRecordPath(io.stateDir)]]).toEqual([[], 0, undefined]);
    return { code, ...answer };
  };

  it("says whether a newer version exists, with its day, and changes no file", async () => {
    expect(await check()).toMatchObject({ code: 0, status: "current", message: "Wavesmith is up to date.", current: { commit: head() } });
    const commit = publish({ "app.txt": "two\n" });
    const date = git(origin, "show", "-s", "--format=%cs", "HEAD");
    expect(await check()).toMatchObject({ code: 0, status: "newer", latest: { commit, date }, message: `A newer version is available, from ${date}.\nTo get it: wavesmith update` });
    // Changes of the person's in a file that stays the same are in nobody's way.
    fs.writeFileSync(here("other.txt"), "mine\n");
    expect(await check()).toMatchObject({ code: 0, status: "newer" });
  });

  it("says why a copy can't update itself", async () => {
    publish({ "app.txt": "two\n", "new.txt": "two\n" });
    fs.writeFileSync(here("new.txt"), "mine\n");
    expect(await check()).toMatchObject({ code: 0, status: "cannot", message: expect.stringContaining("the newest version changes them too: new.txt.") });
    fs.rmSync(here("new.txt"));
    git(root, "commit", "-q", "--allow-empty", "-m", "mine");
    expect(await check()).toMatchObject({ code: 0, status: "cannot", message: expect.stringContaining("commits of its own") });
    git(root, "checkout", "-q", "--detach");
    expect(await check()).toMatchObject({ code: 0, status: "cannot", message: expect.stringContaining("not on a branch that gets updates") });
    fs.renameSync(here(".git"), path.join(dir, "git"));
    expect(await check()).toMatchObject({ code: 0, status: "cannot", current: null, message: expect.stringContaining("no .git folder") });
  });

  it("names the place it asks without contacting it, and never the whole address", () => {
    expect(originAddress(realIo().git)).toBe(origin);
    const place = (address: string) => originPlace(address);
    expect(place(origin)).toEqual({ name: "a folder on this computer", local: true });
    expect(place("file:///srv/copy.git").local).toBe(true);
    for (const address of ["https://github.com/ada/w.git", "https://ada:secret@GitHub.com/ada/w.git", "git@github.com:ada/w.git", "ssh://git@github.com:22/ada/w.git", "github.com:ada/w.git"]) {
      expect(place(address), address).toEqual({ name: "github.com", local: false });
    }
    expect(place("http://127.0.0.1:3189/w.git")).toEqual({ name: "127.0.0.1", local: true });
    expect(place("http://[::1]:3189/w.git").local).toBe(true);
    expect(place("https://127.0.0.1.example.com/w.git").local).toBe(false);
    git(root, "checkout", "-q", "--detach");
    expect(originAddress(realIo().git)).toBeNull();
  });

  it("never shows a part of an address that could be a secret", () => {
    const said = (address: string, text: string) => {
      const git = ((args: string[]) => ({ code: 0, stdout: args[0] === "ls-remote" ? address : "main", stderr: "" })) as CliIo["git"];
      return hideAddress(git)?.(text) ?? null;
    };
    // Not written as an address should be, or a name from the settings of ssh.
    const odd = [
      "https://user:pa/ss@github.com/x", "https://ada:p@ss/w@github.com/x", "https://ada:p@ss.word/w@github.com/x", "https://ada:12/ss@github.com/x",
      "https://ada:p?ss@github.com/x", "https://ada:12#ss@github.com/x", "https://ada:p ss@github.com/x", "https://ada:p\\ss@github.com/x",
      "https://ss/w@github.com/x", "https://p.ss:80/w@github.com/x", "https://github.com/x?token=ss", "ada:p@ss:w@github.com:x", "ada:pass/x@github.com:x",
      "gh:ada/w.git", "git@work:ada/w.git", "git@github.com-work:ada/w.git", "ext::sh -c pass", "https://pass", "pass:x",
    ];
    for (const address of odd) {
      expect(originPlace(address), address).toEqual({ name: null, local: false });
      expect(said(address, `fatal: unable to access '${address}': Could not resolve host: ss`), address).toBeNull();
    }
    for (const address of ["https://ada:secret@github.com/ada/w.git", "https://secret@github.com/ada/w.git", "secret@github.com:ada/w.git", "https://ada:s'secret@github.com/ada/w.git"]) {
      expect(originPlace(address), address).toEqual({ name: "github.com", local: false });
      expect(said(address, `fatal: unable to access '${address}': no answer`), address).toMatch(/^fatal: unable to access '.*github\.com.*': no answer$/);
      expect(said(address, `From ${address}\nfatal: '${address}'`), address).not.toMatch(/secret|ada:/);
    }
    expect(said("/srv/w.git", "From /srv/w")).toBe("From /srv/w");
  });

  it("shows nothing of an odd address in its answer, its log and its note", async () => {
    // Nobody is there: the port is closed, and no name is looked up.
    const address = "http://eve:pa/55word@127.0.0.1:9/w.git";
    git(root, "remote", "set-url", "origin", address);
    const { io } = copy();
    expect(await run(["update"], io)).toBe(1);
    expect(io.err).toContain("Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection");
    expect(io.out + io.err + io.log + JSON.stringify(io.written)).not.toMatch(/55word|eve:|git said/);
    expect((await realIo().step("git", ["pull", "--ff-only"])).code).not.toBe(0);
    const log = fs.readFileSync(path.join(dir, "state", "wavesmith.log"), "utf8");
    expect(log).toContain("Its own words are left out here, because the address of this copy is not written in a usual way.");
    expect(log).not.toMatch(/55word|eve/);
  });

  it("cleans an address whose password has two quote marks in it", () => {
    const line = "fatal: unable to access 'https://ada:s'ab'cd@github.com/x.git/': no answer";
    expect(withoutLogins(line)).toBe("fatal: unable to access 'https://github.com/x.git/': no answer");
    const git = ((args: string[]) => ({ code: 0, stdout: args[0] === "ls-remote" ? "https://ada:s'ab'cd@github.com/x.git" : "main", stderr: "" })) as CliIo["git"];
    expect(hideAddress(git)!(line)).toBe("fatal: unable to access 'github.com': no answer");
    expect(hideAddress(git)!("ada:s'ab'cd@github.com:x.git")).toBe("github.com:x.git");
  });

  it("a hanging question ends at its limit, and says so", async () => {
    publish({ "app.txt": "two\n" });
    // The real way to git, with a program in the place of ssh that never answers.
    vi.stubEnv("GIT_SSH_COMMAND", "sleep 30 #");
    git(root, "remote", "set-url", "origin", "ssh://git@example.invalid/w.git");
    const began = Date.now();
    expect(realIo().git(["ls-remote", "origin"], {}, 700)).toMatchObject({ late: true });
    expect(Date.now() - began).toBeLessThan(5000);
    const limits: (number | undefined)[] = [];
    const { io, events } = copy();
    const real = io.git;
    io.git = (args, more, limit) => {
      if (args[0] !== "ls-remote") return real(args, more, limit);
      limits.push(limit);
      return { code: 1, stdout: "", stderr: "spawnSync git ETIMEDOUT", late: true };
    };
    expect(await run(["update"], io)).toBe(1);
    expect(io.err).toBe("Wavesmith asked whether there is a newer version, and got no answer within 2 minutes. So it stopped asking.\nFix: check the internet connection, then try again.\n");
    expect([limits, events]).toEqual([[120_000], []]);
  });

  it("fails only when the question did not get through", async () => {
    fs.renameSync(origin, `${origin}-gone`);
    expect(await check()).toMatchObject({ code: 1, status: "no-answer", message: expect.stringContaining("Fix: check the internet connection") });
  });

  it("takes --json only where there is one answer", async () => {
    for (const args of [["start", "--json"], ["start", "--check"], ["stop", "--background"]]) {
      const { io } = copy();
      expect(await run(args, io), args.join(" ")).toBe(1);
      expect(io.out).toContain("Unknown option");
      expect(io.execs).toEqual([]);
    }
  });
});

describe("wavesmith update", () => {
  it("stops, updates and starts the new version, and keeps no old build", async () => {
    const commit = publish({ "app.txt": "two\n" });
    const { io, events } = copy();
    expect(await run(["update"], io), io.err).toBe(0);
    expect(events).toEqual(["stopped", "started build-two at two"]);
    expect(head()).toBe(commit);
    expect(io.execs).toEqual(updateCommands());
    expect(fs.existsSync(here(".next-before-update"))).toBe(false);
    expect(io.out).toContain("Wavesmith is updated, and it is running again.\n");
    expect(io.out).not.toMatch(/wavesmith (start|stop)/);
    publish({ "app.txt": "three\n" });
    const { io: still } = copy({ running: false });
    expect(await run(["update"], still)).toBe(0);
    expect(still.spawned).toBe(0);
    expect(still.out).toContain("Wavesmith is updated.\nTo start it: wavesmith start\n");
  });

  it.each([
    ["install", "The parts of the new version could not be installed."],
    ["build", "The new version could not be built."],
    ["start", "The new version did not start."],
  ])("goes back after a failed step: %s", async (fails, why) => {
    const before = head();
    const commit = publish({ "app.txt": "two\n" });
    fs.writeFileSync(here("other.txt"), "mine\n");
    const { io, events, note } = copy({ fails });
    expect(await run(["update"], io)).toBe(1);
    expect([head(), read("app.txt"), read("other.txt"), git(root, "branch", "--show-current")]).toEqual([before, "one\n", "mine\n", "main"]);
    expect(read(".next/BUILD_ID")).toBe("build-one");
    expect(fs.existsSync(here(".next/half"))).toBe(false);
    expect(fs.existsSync(here(".next-before-update"))).toBe(false);
    expect(events.at(-1)).toBe("started build-one at one");
    // The packages fit the version before again.
    expect(io.execs.at(-1)).toEqual([...updateCommands()[1]!, "--prefer-offline"]);
    expect(io.err).toContain(`The update did not work. ${why} Wavesmith is as it was before, and it is running again.\n`);
    expect(note()).toMatchObject({ status: "went-back", from: before, to: commit });
  });

  it("without a running copy, goes back and starts none", async () => {
    publish({ "app.txt": "two\n" });
    fs.rmSync(here(".next"), { recursive: true });
    const { io } = copy({ fails: "build", running: false });
    expect(await run(["update"], io)).toBe(1);
    expect(io.err).toContain("Wavesmith is as it was before.\n");
    // There was no build. What the failed one left would look like one to the next start.
    expect(fs.existsSync(here(".next"))).toBe(false);
    expect(io.spawned).toBe(0);
  });

  it("does not write over a file that was changed meanwhile, and names the one thing to do", async () => {
    publish({ "app.txt": "two\n" });
    const { io, note } = copy({ fails: "build" });
    const step = io.step;
    io.step = async (command, args) => {
      if (args.includes("build")) fs.writeFileSync(here("app.txt"), "mine\n");
      return step(command, args);
    };
    expect(await run(["update"], io)).toBe(1);
    expect(read("app.txt")).toBe("mine\n");
    expect(io.err).toContain("going back did not work either. Your songs are safe.\nFix: run the installer, which puts Wavesmith in order: cd ~/Wavesmith && ./scripts/install.sh\n");
    expect(note()?.status).toBe("failed");
  });

  it("stops nothing when the origin does not answer, or when a file is in the way", async () => {
    publish({ "app.txt": "two\n" });
    fs.writeFileSync(here("app.txt"), "mine\n");
    const blocked = copy();
    expect(await run(["update"], blocked.io)).toBe(1);
    expect(blocked.io.err).toContain("Files in its folder were changed");
    fs.renameSync(origin, `${origin}-gone`);
    const offline = copy();
    expect(await run(["update"], offline.io)).toBe(1);
    expect(offline.io.err).toContain("check the internet connection");
    for (const { io, events, note } of [blocked, offline]) {
      expect([events, io.execs]).toEqual([[], []]);
      expect(io.out).toBe("Nothing was changed.\n");
      expect(note()).toMatchObject({ status: "failed", message: io.err.trim() });
    }
    expect(read("app.txt")).toBe("mine\n");
  });

  it("starts the same version again when the download fails after the stop", async () => {
    const { io, events } = copy({ fails: "pull" });
    publish({ "app.txt": "two\n" });
    io.step = async (command, args) => (io.execs.push([command, ...args]), { code: 1 });
    expect(await run(["update"], io)).toBe(1);
    expect(events).toEqual(["stopped", "started build-one at one"]);
    expect(io.execs).toEqual([updateCommands()[0]]);
    expect(io.err).toContain("The new version could not be downloaded. Wavesmith is as it was before");
  });

  it("leaves a record of the update, and its words in the log", async () => {
    const from = head();
    const to = publish({ "app.txt": "two\n" });
    const { io, note } = copy();
    const seen: (string | null | undefined)[] = [];
    const write = io.replaceText;
    io.replaceText = (file, text) => {
      if (write(file, text) && file.endsWith("update.json") && note()?.status === "running") seen.push(note()?.step);
      return true;
    };
    expect(await run(["update"], io)).toBe(0);
    expect(seen).toEqual([null, "download", "download", "packages", "library", "build", "start", "menu-bar"]);
    const last = note()!;
    expect(last).toMatchObject({ status: "updated", from, to, message: "Wavesmith is updated, and it is running again." });
    expect(Date.parse(last.finishedAt!)).toBeGreaterThanOrEqual(Date.parse(last.startedAt));
    expect(io.log).toBe(io.out);
    for (const broken of [null, "", "{", "[]", '{"status":"odd","startedAt":"x"}']) expect(readUpdateRecord(broken)).toBeNull();
  });

  it("goes back to the version that worked, also when the update before was cut short", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    git(root, "pull", "-q", "--ff-only");
    kept.keepBuild(root, before);
    const { io } = copy({ fails: "build", running: false });
    expect(await run(["update"], io)).toBe(1);
    expect([head(), read(".next/BUILD_ID")]).toEqual([before, "build-one"]);
    expect(fs.existsSync(here(".next/WAVESMITH_COMMIT"))).toBe(false);
  });

  it("keeps the commit from before with the kept build, whatever the updates in between said", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    // It is there from the first change on.
    const seen: (string | null)[] = [];
    const cut = copy({ fails: "build" });
    const step = cut.io.step;
    cut.io.step = (command, args, options) => (seen.push(kept.keptCommit(root)), step(command, args, options));
    await run(["update"], cut.io);
    expect(seen.slice(0, 4)).toEqual([before, before, before, before]);
    // Cut short in the build, as by a power cut.
    git(root, "pull", "-q", "--ff-only");
    kept.keepBuild(root, before);
    // One without a connection, which used to write over the only note of that commit.
    fs.renameSync(origin, `${origin}-gone`);
    expect(await run(["update"], copy({ running: false }).io)).toBe(1);
    fs.renameSync(`${origin}-gone`, origin);
    const asked = copy({ running: false }).io;
    expect(await run(["update", "--check"], asked)).toBe(0);
    expect(asked.out).toBe("The last update did not finish.\nTo finish it: wavesmith update\n");
    const { io, note } = copy({ fails: "build", running: false });
    expect(await run(["update"], io)).toBe(1);
    expect(io.err).toContain("Wavesmith is as it was before.");
    expect([head(), read("app.txt"), read(".next/BUILD_ID"), note()?.from]).toEqual([before, "one\n", "build-one", before]);
    // And with a version that can be built, the next one finishes it.
    git(root, "pull", "-q", "--ff-only");
    kept.keepBuild(root, before);
    expect(await run(["update"], copy({ running: false }).io)).toBe(0);
    expect([read(".next/BUILD_ID"), kept.hasKeptBuild(root)]).toEqual(["build-two", false]);
  });

  it("goes back when the note can't be written, and keeps the note from before whole", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    const file = updateRecordPath(path.join(dir, "state"));
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, "the note from before");
    const real = realIo();
    const write = fs.writeFileSync;
    // A full disk leaves an empty file behind, and an error.
    const full = vi.spyOn(fs, "writeFileSync").mockImplementation((to, data, options) => {
      if (!String(to).includes("update.json")) return write(to, data, options);
      write(to, "");
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    });
    try {
      const { io, events } = copy({ fails: "build", stateDir: path.dirname(file), replaceText: real.replaceText });
      expect(await run(["update"], io)).toBe(1);
      expect(io.err).toContain("Wavesmith is as it was before, and it is running again.");
      expect([head(), read(".next/BUILD_ID"), events.at(-1)]).toEqual([before, "build-one", "started build-one at one"]);
      expect(fs.readdirSync(path.dirname(file))).toEqual(["update.json"]);
      expect(fs.readFileSync(file, "utf8")).toBe("the note from before");
    } finally {
      full.mockRestore();
    }
    expect(real.replaceText(file, "new")).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe("new");
  });

  it("update waits while a song is being made, and changes nothing", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    for (const args of [["update"], ["update", "--background"]]) {
      const { io, events } = copy({ songInProgress: async () => true, spawnUpdate: () => { throw new Error("started"); } });
      expect(await run(args, io), args.join(" ")).toBe(1);
      expect(io.err).toBe(
        "Wavesmith is making a song right now, so it was not updated. Nothing was changed.\n" +
          "When the song is done, run: wavesmith update\nTo end it now, and lose that song: wavesmith stop, then: wavesmith update\n",
      );
      expect([events, io.execs, head(), read(".next/BUILD_ID")]).toEqual([[], [], before, "build-one"]);
    }
    // No answer is no reason to wait.
    expect(await run(["update"], copy({ songInProgress: async () => null }).io)).toBe(0);
  });

  it("update waits while a setup or a download is under way, as for a song", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    const setup = { "setup-progress.json": JSON.stringify({ running: true, process: { pid: 77, startedAt: "installer" } }) };
    for (const args of [["update"], ["update", "--background"]]) {
      const never = { spawnUpdate: () => { throw new Error("started"); } };
      const downloads = copy({ ...never, downloadInProgress: async (port) => port === 3000 });
      const sets = copy(never);
      const read = sets.io.readText;
      sets.io.readText = (file) => setup[path.basename(file) as keyof typeof setup] ?? read(file);
      const known = sets.io.processIdentity;
      sets.io.processIdentity = (pid) => (pid === 77 ? { command: "bash scripts/setup.sh", startedAt: "installer" } : known(pid));
      const at = sets.io.modifiedAt;
      sets.io.modifiedAt = (file) => (path.basename(file) in setup ? Date.now() : at(file));
      for (const [{ io, events, note }, now] of [[downloads, "Wavesmith is downloading a model right now"], [sets, "Wavesmith is being set up right now"]] as const) {
        expect(await run(args, io), now).toBe(1);
        expect(io.err).toMatch(new RegExp(`^${now}, so it was not updated\\. Nothing was changed\\.\nWhen the .* is done, run: wavesmith update\n$`));
        expect([events, io.execs, head(), read(".next/BUILD_ID") ?? "build-one"]).toEqual([[], [], before, "build-one"]);
        expect(note()).toMatchObject({ status: "failed", message: expect.stringContaining(now) });
      }
    }
    // An app from before this question does not say.
    expect(await run(["update"], copy({ downloadInProgress: async () => null }).io)).toBe(0);
  });

  it("a song that begins right before the stop is not lost", async () => {
    publish({ "app.txt": "two\n" });
    let asked = 0;
    const { io, events } = copy({ songInProgress: async () => (asked += 1) > 1 });
    expect(await run(["update"], io)).toBe(1);
    expect([events, io.execs, asked]).toEqual([[], [], 2]);
  });

  it("the record is written when the update begins, before anybody is asked, and pages have time to see it", async () => {
    publish({ "app.txt": "two\n" });
    const { io, note, events } = copy();
    const seen: unknown[] = [];
    const lookUp = io.git;
    io.git = (args, more) => {
      if (args[0] === "ls-remote" && seen.length === 0) seen.push(note());
      return lookUp(args, more);
    };
    const waits: number[] = [];
    io.sleep = (ms) => {
      if (events.length === 0) waits.push(ms);
    };
    const began = Date.now();
    expect(await run(["update"], io)).toBe(0);
    expect(seen).toEqual([expect.objectContaining({ status: "running", step: null, finishedAt: null })]);
    const { startedAt } = seen[0] as { startedAt: string };
    expect(Date.parse(startedAt)).toBeGreaterThanOrEqual(began);
    expect(note()).toMatchObject({ status: "updated", startedAt });
    expect(Math.max(...waits)).toBeGreaterThan(3000);
  });

  it("keeps only the lines of that update, and none that the app wrote before it", async () => {
    publish({ "app.txt": "two\n" });
    const { io, note } = copy({ fails: "pull" });
    io.log = "GET /api/songs 200\nsomething else went wrong\n";
    io.logText = () => io.log;
    io.step = async () => (io.appendLog("fatal: no answer\n"), { code: 1 });
    expect(await run(["update"], io)).toBe(1);
    expect(note()!.log).toEqual(["$ git pull --ff-only", "fatal: no answer"]);
  });

  it("no answer from this version is not nothing under way: it is asked again, and then left running", async () => {
    publish({ "app.txt": "two\n" });
    const same = { runningApp: async () => ({ build: "build-one", setupCommand: null }) };
    let asks = 0;
    const quiet = copy({ ...same, songInProgress: async () => ((asks += 1), null) });
    expect(await run(["update"], quiet.io)).toBe(1);
    expect(quiet.io.err).toMatch(/^Wavesmith is busy and does not answer, so it was not updated\. Nothing was changed\.\nWait a moment, then run: wavesmith update\n/);
    expect([asks, quiet.events, quiet.io.execs, quiet.note()?.name]).toEqual([2, [], [], "busy"]);
    // The same for the question about a download, and for one that answers nothing at all but was started from this build.
    const download = copy({ ...same, songInProgress: async () => false, downloadInProgress: async () => null });
    expect(await run(["update"], download.io)).toBe(1);
    expect(download.note()?.name).toBe("busy");
    const silent = copy({ runningApp: async () => "silent" });
    const at = silent.io.modifiedAt;
    silent.io.modifiedAt = (file) => (file.endsWith("wavesmith.pid") ? Date.now() : at(file));
    expect(await run(["update"], silent.io)).toBe(1);
    expect([silent.note()?.name, silent.events]).toEqual(["busy", []]);
    // The second answer counts.
    let tries = 0;
    const slow = copy({ ...same, songInProgress: async () => ((tries += 1) === 1 ? null : false), downloadInProgress: async () => false });
    expect(await run(["update"], slow.io)).toBe(0);
    // An older one may not know the question.
    publish({ "app.txt": "three\n" });
    expect(await run(["update"], copy({ runningApp: async () => ({ build: "build-zero", setupCommand: null }) }).io)).toBe(0);
  });

  it("start asks about a download before it stops a copy, and about a song and a setup", async () => {
    const older = { buildId: () => "build-one", runningApp: async () => ({ build: "build-zero", setupCommand: null }) };
    const setup = JSON.stringify({ running: true, process: { pid: 77, startedAt: "installer" } });
    for (const [more, words] of [
      [{ downloadInProgress: async () => true }, "it is downloading a model right now, so it was left running.\nWhen the download is done, run: wavesmith start\n"],
      [{ songInProgress: async () => true }, "it is making a song right now, so it was left running.\nWhen the song is done, run: wavesmith start\n"],
      [{ readText: (file: string) => (file.endsWith("setup-progress.json") ? setup : file.endsWith("wavesmith.pid") ? record : null) }, "it is being set up right now, so it was left running.\nWhen the setup is done, run: wavesmith start\n"],
    ] as const) {
      const { io, events } = copy({ ...older, ...more });
      const known = io.processIdentity;
      io.processIdentity = (pid) => (pid === 77 ? { command: "bash scripts/setup.sh", startedAt: "installer" } : known(pid));
      const at = io.modifiedAt;
      io.modifiedAt = (file) => (file.endsWith("setup-progress.json") ? Date.now() : at(file));
      expect(await run(["start"], io), words).toBe(1);
      expect(io.err).toContain(words);
      expect(events).toEqual([]);
    }
    const free = copy(older);
    expect(await run(["start"], free.io)).toBe(0);
    expect(free.events).toEqual(["stopped", "started build-one at one"]);
  });

  it("a setup whose process is gone is not under way, and one that can't be judged names the installer", async () => {
    publish({ "app.txt": "two\n" });
    const with_ = (process: object | undefined, identity: CliIo["processIdentity"]) => {
      const made = copy({ running: false, processIdentity: identity });
      const { readText, modifiedAt } = made.io;
      made.io.readText = (file) => (file.endsWith("setup-progress.json") ? JSON.stringify({ running: true, process }) : readText(file));
      made.io.modifiedAt = (file) => (file.endsWith("setup-progress.json") ? Date.now() : modifiedAt(file));
      return made;
    };
    const installer = { pid: 77, startedAt: "one" };
    const alive = with_(installer, () => ({ command: "bash", startedAt: "one" }));
    expect(await run(["update"], alive.io)).toBe(1);
    expect(alive.note()?.name).toBe("setup");
    const old = with_(undefined, () => null);
    expect(await run(["update"], old.io)).toBe(1);
    expect(old.note()?.name).toBe("setup-unsure");
    expect(old.io.err).toContain("Fix: if it is no longer running, run the installer again: cd ~/Wavesmith && ./scripts/install.sh\n");
    expect(old.io.err).not.toMatch(/restart|computer again/);
    // Gone, or its number belongs to another program now.
    for (const now of [null, { command: "vim", startedAt: "two" }]) {
      expect(await run(["update"], with_(installer, () => now).io)).toBe(0);
      publish({ "app.txt": `${now?.command}\n` });
    }
  });

  it("the step that an update was in is known when the update is gone, and only while it is at work", async () => {
    const real = realIo();
    expect(real.stepLeft()).toBe(false);
    const step = real.step("sleep", ["1"]);
    expect(real.stepLeft()).toBe(true);
    await step;
    expect(real.stepLeft()).toBe(false);
  });

  it("keeps the last lines of the step that failed, without a login", async () => {
    publish({ "app.txt": "two\n" });
    const { io, note } = copy({ fails: "build" });
    const step = io.step;
    io.step = async (command, args) => {
      if (args.includes("build")) io.appendLog(`${"x\n".repeat(50)}\x1b[31mhttps://ada:secret@example.com/ is odd\x1b[0m\nModule not found\n`);
      return step(command, args);
    };
    io.logText = () => io.log;
    expect(await run(["update"], io)).toBe(1);
    const { log } = note()!;
    expect(log).toHaveLength(25);
    expect(log.slice(-2)).toEqual(["https://example.com/ is odd", "Module not found"]);
  });

  it("nothing newer stops nothing, also with a song in progress, and restarts only a copy older than its build", async () => {
    const answers = (build: string) => ({ buildId: () => "build-one", runningApp: async () => ({ build, setupCommand: null }) });
    const same = copy({ ...answers("build-one"), songInProgress: async () => true });
    expect(await run(["update"], same.io)).toBe(0);
    expect([same.events, same.io.execs, same.io.out, same.io.err]).toEqual([[], [], "Wavesmith is up to date.\n", ""]);
    expect(same.note()).toMatchObject({ status: "updated", message: "Wavesmith is up to date." });
    // As after the update of an older command, which did not see the running copy.
    const older = copy(answers("build-zero"));
    expect(await run(["update"], older.io)).toBe(0);
    expect(older.events).toEqual(["stopped", "started build-one at one"]);
    expect(older.io.execs).toEqual([]);
    expect(older.io.out).toContain("Wavesmith was updated while it was running. Restarting it.\n");
    const singing = copy({ ...answers("build-zero"), songInProgress: async () => true });
    expect(await run(["update"], singing.io)).toBe(1);
    expect(singing.events).toEqual([]);
    expect(singing.io.err).toContain("When the song is done, run: wavesmith start\n");
  });

  it("a start that began before is waited for, and none begins in between", async () => {
    publish({ "app.txt": "two\n" });
    let tries = 0;
    const { io, events } = copy({ acquireStartLock: () => (tries += 1) > 3 });
    expect(await run(["update"], io)).toBe(0);
    expect(io.out).toMatch(/^Wavesmith is starting\. The update begins when that is done\. To leave it, press Control-C\.\n/);
    expect(events[0]).toBe("stopped");
    const stuck = copy({ acquireStartLock: () => false });
    expect(await run(["update"], stuck.io)).toBe(1);
    expect([stuck.events, stuck.io.execs]).toEqual([[], []]);
    expect(stuck.note()).toMatchObject({ status: "failed", message: stuck.io.err.trim() });
    // The update began after start had looked, and before it had its lock.
    let looks = 0;
    const late = copy({ running: false, updateRunning: () => (looks += 1) > 1 });
    expect(await run(["start"], late.io)).toBe(1);
    expect(late.io.spawned).toBe(0);
  });

  it("while it goes back no Control-C reaches a step, and what could not be put back is said as it is", async () => {
    publish({ "app.txt": "two\n" });
    const before = head();
    const { io, note } = copy({ fails: "build" });
    const step = io.step;
    const shielded: [string, boolean | undefined][] = [];
    io.step = async (command, args, options) => {
      shielded.push([args.at(-1)!, options?.shielded]);
      return args.includes("--prefer-offline") ? { code: 130 } : step(command, args, options);
    };
    expect(await run(["update"], io)).toBe(1);
    expect(shielded.slice(-3)).toEqual([["build", false], [before, true], ["--prefer-offline", true]]);
    expect(io.err).toContain("The version from before is in place again, and it is running, but its packages could not all be put back.\nFix: cd ~/Wavesmith && ./scripts/install.sh\n");
    expect([head(), read(".next/BUILD_ID"), note()?.status]).toEqual([before, "build-one", "went-back"]);
  });

  it("a shielded step is in a group of its own", async () => {
    const group = async (shielded: boolean) => {
      const real = realIo();
      const from = real.logText()?.length ?? 0;
      await real.step("sh", ["-c", "ps -o pgid= -p $$; echo $$"], { shielded });
      const [own, pid] = real.logText()!.slice(from).trim().split(/\s+/);
      return own === pid;
    };
    expect([await group(false), await group(true)]).toEqual([false, true]);
  });

  it("stop, status and update load without any package", () => {
    const place = path.join(dir, "bare");
    fs.cpSync(path.join(process.cwd(), "cli"), path.join(place, "cli"), { recursive: true });
    fs.writeFileSync(path.join(place, "package.json"), '{"type":"module"}');
    for (const [args, text] of [[["stop"], "Wavesmith is not running.\n"], [["status", "--json"], '{"state":"stopped","port":3189}\n'], [["update", "--check"], "no .git folder"]] as const) {
      const ran = spawnSync(process.execPath, ["--experimental-strip-types", path.join(place, "cli/main.ts"), ...args], {
        cwd: place, encoding: "utf8", env: { ...process.env, WAVESMITH_ROOT: place, WAVESMITH_STATE_DIR: path.join(dir, "bare-state"), PORT: "3189", HOME: dir },
      });
      expect(ran.stdout, ran.stderr).toContain(text);
    }
  });

  it("says what to do when packages are missing, in plain words", () => {
    const place = path.join(dir, "bare");
    for (const name of ["cli", "scripts"]) fs.cpSync(path.join(process.cwd(), name), path.join(place, name), { recursive: true });
    fs.writeFileSync(path.join(place, "package.json"), '{"type":"module"}');
    // One of the two is there.
    fs.mkdirSync(path.join(place, "node_modules/better-sqlite3"), { recursive: true });
    fs.writeFileSync(path.join(place, "node_modules/better-sqlite3/package.json"), "{}");
    const command = (...args: string[]) =>
      spawnSync("bash", [path.join(place, "scripts/wavesmith"), ...args], { encoding: "utf8", env: { ...process.env, HOME: dir, WAVESMITH_STATE_DIR: path.join(dir, "bare-state"), PORT: "3189" } });
    for (const word of ["status", "start", "open", "doctor"]) {
      const ran = command(word);
      expect(ran.status, word).toBe(1);
      expect(ran.stdout + ran.stderr, word).toMatch(
        /^Parts of Wavesmith are missing, because its last update or install has not finished\. Your songs are safe\.\nFix: run the installer again: cd \S.*bare && \.\/scripts\/install\.sh\n$/,
      );
    }
    const stop = command("stop");
    expect([stop.status, stop.stdout]).toEqual([0, "Wavesmith is not running.\n"]);
    expect(stop.stderr).not.toMatch(/Error|^ {4}at /m);
  }, 30_000);

  it("runs once at a time, and start waits for it", async () => {
    for (const command of ["update", "start"]) {
      const { io } = copy({ running: false, updateRunning: () => true });
      expect(await run([command], io)).toBe(1);
      expect(io.err).toContain("Wavesmith is being updated");
      expect([io.execs, io.spawned]).toEqual([[], 0]);
    }
  });

  it("goes on as a process of its own when the app started it, or when it is told to", async () => {
    publish({ "app.txt": "two\n" });
    for (const [args, startedByApp] of [[["update", "--no-open"], true], [["update", "--background", "--no-open"], false]] as const) {
      const spawned: string[][] = [];
      const { io, events } = copy({ startedByApp: () => startedByApp, spawnUpdate: (more) => spawned.push(more) });
      expect(await run(args, io)).toBe(0);
      expect(spawned).toEqual([["--no-open"]]);
      expect([events, io.execs]).toEqual([[], []]);
    }
  });

  it("one that goes on by itself says before what it would refuse, and writes it down", async () => {
    const both = async (more: Parameters<typeof copy>[0]) => {
      const answers = [];
      for (const args of [["update"], ["update", "--background"]]) {
        const made = copy({ ...more, spawnUpdate: () => { throw new Error("started"); } });
        const code = await run(args, made.io);
        answers.push([code, made.io.out, made.io.err, made.note()?.status, made.note()?.message, made.io.execs, made.events]);
      }
      expect(answers[1]).toEqual(answers[0]);
      return answers[0]!;
    };
    // Nothing newer, also with a song in progress.
    const same = { runningApp: async () => ({ build: "build-one", setupCommand: null }), songInProgress: async () => true };
    expect((await both(same)).slice(0, 2)).toEqual([0, "Wavesmith is up to date.\n"]);
    const older = { ...same, runningApp: async () => ({ build: "build-zero", setupCommand: null }) };
    expect((await both(older)).slice(0, 4)).toEqual([1, "", expect.stringContaining("run: wavesmith start\n"), "failed"]);
    publish({ "app.txt": "two\n" });
    // One that was started by hand.
    const byHand = { running: false, listenAddresses: () => ["127.0.0.1"], loopbackListeners: () => [{ pid: 9, ours: true, elsewhere: false }] };
    expect((await both(byHand)).slice(0, 4)).toEqual([1, "", expect.stringContaining("Then run: wavesmith update\n"), "failed"]);
    fs.renameSync(origin, `${origin}-gone`);
    expect((await both({})).slice(0, 2)).toEqual([1, "Nothing was changed.\n"]);
    // A copy that is older than its build is restarted, by the process of its own.
    fs.renameSync(`${origin}-gone`, origin);
    git(root, "pull", "-q", "--ff-only");
    buildAt("build-two", seconds() + 5);
    const spawned: string[][] = [];
    const { io, events } = copy({ ...older, songInProgress: async () => false, spawnUpdate: (args) => spawned.push(args) });
    expect(await run(["update", "--background"], io)).toBe(0);
    expect([spawned, events]).toEqual([[[]], []]);
    expect(io.out).toMatch(/^Nothing newer is there\. .* is restarted now\.\n/);
  });

  it("a step gets none of what Next and pnpm set for the app", () => {
    const env = { PATH: "/bin", HOME: "/h", PORT: "3000", NODE_ENV: "production", npm_command: "exec", npm_config_registry: "r", NEXT_RUNTIME: "nodejs", __NEXT_PROCESSED_ENV: "1", NEXT_TELEMETRY_DISABLED: "1", WAVESMITH_DAEMON: "1", WAVESMITH_STARTED_WITH: "PATH", WAVESMITH_STATE_DIR: "/s" };
    expect(cleanEnv(env)).toEqual({ PATH: "/bin", HOME: "/h", PORT: "3000", npm_config_registry: "r", NEXT_TELEMETRY_DISABLED: "1", WAVESMITH_STATE_DIR: "/s" });
  });

  it("an update that was killed does not stand in the way of the next one", () => {
    const lock = updateLockDir(path.join(dir, "state"));
    const command = { command: "node /w/cli/main.ts update", startedAt: "1", executable: "/usr/bin/node" };
    expect(lockIsHeld(lock, () => command)).toBe(false);
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, "owner"), JSON.stringify({ pid: 5, startedAt: "1" }));
    expect(lockIsHeld(lock, () => command)).toBe(true);
    expect(lockIsHeld(lock, () => null)).toBe(false);
    expect(lockIsHeld(lock, () => ({ ...command, startedAt: "2" }))).toBe(false);
  });

  it("prepares the library in the folder that .env names, which may not be there yet", async () => {
    fs.writeFileSync(here(".env"), "DATA_DIR=../songs\n");
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ws-pnpm-"));
    fs.writeFileSync(path.join(bin, "pnpm"), '#!/bin/sh\n[ -d "$DATA_DIR" ] && echo "library in $DATA_DIR"\n', { mode: 0o755 });
    vi.stubEnv("DATA_DIR", undefined);
    vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
    const real = realIo();
    expect(await real.step("pnpm", ["db:migrate"])).toEqual({ code: 0 });
    expect(real.logText()).toBe(`library in ${path.join(dir, "songs")}\n`);
    fs.rmSync(bin, { recursive: true });
  });

  it("the real step shows what a program prints, and puts it in the log", async () => {
    const real = realIo();
    expect(await real.step("sh", ["-c", "echo to-the-log; echo and-this >&2; exit 3"])).toEqual({ code: 3 });
    expect(real.logText()?.split("\n").sort()).toEqual(["", "and-this", "to-the-log"]);
    expect(await real.step("wavesmith-no-such-program", [])).toEqual({ code: 1 });
  });
});

describe("the build and the files", () => {
  /** The files of a next version, as the command before this one and the installer leave them when their packages step fails. */
  const pulled = () => {
    const commit = publish({ "app.txt": "two\n" });
    git(root, "pull", "-q", "--ff-only");
    return commit;
  };

  it("an older build on newer files is not up to date: update finishes it, and --check says so", async () => {
    const before = head();
    const commit = pulled();
    const asked = copy().io;
    expect(await run(["update", "--check"], asked)).toBe(0);
    expect(asked.out).toBe("The newest files are here, but Wavesmith was not built from them yet.\nTo finish it: wavesmith update\n");
    const { io, events, note } = copy();
    expect(await run(["update"], io), io.err).toBe(0);
    expect(io.execs).toEqual(updateCommands());
    expect(events).toEqual(["stopped", "started build-two at two"]);
    expect(io.out).not.toContain("up to date");
    expect(note()).toMatchObject({ status: "updated", from: before, to: commit });
    // Now it is, by the note in the build.
    expect(read(".next/WAVESMITH_BUILT_FROM")).toBe(`${commit}\nbuild-two\n`);
    const again = copy({ running: false }).io;
    expect(await run(["update"], again)).toBe(0);
    expect([again.execs, again.out]).toEqual([[], "Wavesmith is up to date.\n"]);
  });

  it("one that can't be finished goes back to the version that the build was made from, and leaves commits of one's own alone", async () => {
    const before = head();
    pulled();
    const { io, events } = copy({ fails: "build" });
    expect(await run(["update"], io)).toBe(1);
    expect([head(), read("app.txt"), read(".next/BUILD_ID"), events.at(-1)]).toEqual([before, "one\n", "build-one", "started build-one at one"]);
    expect(builtFrom(copy().io)).toEqual({ status: "current", commit: before });
    git(root, "pull", "-q", "--ff-only");
    git(root, "commit", "-q", "--allow-empty", "-m", "mine");
    const mine = head();
    expect(await run(["update"], copy({ fails: "build" }).io)).toBe(1);
    expect([head(), read(".next/BUILD_ID"), builtFrom(copy().io).status]).toEqual([mine, "build-one", "older"]);
  });

  it("an update that did not finish has a state of its own for programs, and start and status name it", async () => {
    const line = "The last update did not finish. To finish it: wavesmith update\n";
    const fine = copy().io;
    expect(await run(["start"], fine)).toBe(0);
    expect(await run(["status"], fine)).toBe(0);
    expect(fine.out).not.toContain("did not finish");
    pulled();
    const asked = copy().io;
    expect(await run(["update", "--check", "--json"], asked)).toBe(0);
    expect(JSON.parse(asked.out)).toMatchObject({ status: "unfinished", current: { commit: head() }, latest: { commit: head() } });
    for (const command of ["start", "status"]) {
      const { io, events } = copy();
      expect(await run([command], io), command).toBe(0);
      expect(io.out.endsWith(line), io.out).toBe(true);
      expect(events, command).toEqual([]);
      const meanwhile = copy({ updateRunning: () => command === "status" }).io;
      if (command === "status") {
        await run([command], meanwhile);
        expect(meanwhile.out).not.toContain(line);
      }
    }
    // Something newer than that is simply newer.
    publish({ "app.txt": "three\n" });
    const newer = copy().io;
    await run(["update", "--check", "--json"], newer);
    expect(JSON.parse(newer.out).status).toBe("newer");
  });

  it("start names wavesmith update when its build fails", async () => {
    pulled();
    const { io } = copy({ running: false });
    io.exec = () => ({ code: 1 });
    expect(await run(["start"], io)).toBe(1);
    expect(io.err).toMatch(/^The build failed\.\nFix: wavesmith update\n/);
  });

  /** An update that was killed with Wavesmith stopped: the note still says that it runs, and the build that works is set aside. */
  const cutShort = (before: string, more: Parameters<typeof copy>[0] = {}) => {
    kept.keepBuild(root, before);
    const made = copy({ running: false, ...more });
    made.io.written[updateRecordPath(made.io.stateDir)] = JSON.stringify({ startedAt: "2026-12-28T10:00:00.000Z", finishedAt: null, from: before, to: null, status: "running", step: "build", message: "" });
    return made;
  };

  it("start finishes an update that was killed, or goes back, and waits for the step that was left", async () => {
    const before = head();
    const commit = pulled();
    let left = 5;
    const asked: string[] = [];
    const finished = cutShort(before, { stepLeft: () => left > 0, sleep: () => void (left -= 1), packagesPresent: () => false });
    const lookUp = finished.io.git;
    finished.io.git = (args, ...more) => (asked.push(args[0]!), lookUp(args, ...more));
    expect(await run(["start"], finished.io), finished.io.err).toBe(0);
    expect(finished.io.out).toMatch(/^The last update was ended in the middle, and its last step is still at work\. Waiting until that is done\.\nThe last update was ended in the middle\. It is finished first/);
    expect(left).toBe(0);
    expect(finished.events).toEqual(["started build-two at two"]);
    expect([head(), kept.hasKeptBuild(root), finished.note()]).toEqual([commit, false, expect.objectContaining({ status: "updated", name: "updated-running", from: before, to: commit })]);
    // Nobody asked for a newer version.
    expect(asked).not.toContain("ls-remote");
    expect(finished.io.execs.map((args) => args.join(" "))).toEqual(["pnpm install --config.confirm-modules-purge=false --prefer-offline", "pnpm db:migrate", "pnpm build"]);

    // One that was ended after its build only has to be started.
    git(root, "reset", "-q", "--hard", commit);
    fs.mkdirSync(path.join(root, ".next-before-update"));
    fs.writeFileSync(here(".next-before-update/BUILD_ID"), "build-one");
    fs.writeFileSync(here(".next-before-update/WAVESMITH_COMMIT"), `${before}\n`);
    const built = copy({ running: false });
    built.io.written[updateRecordPath(built.io.stateDir)] = JSON.stringify({ startedAt: "2026-12-28T10:00:00.000Z", status: "running" });
    expect(await run(["start"], built.io)).toBe(0);
    expect([built.io.execs, built.events, kept.hasKeptBuild(root)]).toEqual([[], ["started build-two at two"], false]);

    // It can't be built.
    fs.rmSync(here(".next"), { recursive: true });
    buildAt("build-one", seconds() - 3600);
    const back = cutShort(before, { fails: "build" });
    expect(await run(["start"], back.io)).toBe(0);
    expect([head(), read(".next/BUILD_ID"), back.events, kept.hasKeptBuild(root)]).toEqual([before, "build-one", ["started build-one at one"], false]);
    expect(back.note()).toMatchObject({ status: "went-back", name: "went-back-running", failed: "build" });

    // It was ended before the files changed: there is nothing to finish.
    const same = cutShort(before);
    expect(await run(["start"], same.io)).toBe(0);
    expect([same.io.execs.some((args) => args.includes("build")), read(".next/BUILD_ID"), same.events]).toEqual([false, "build-one", ["started build-one at one"]]);
    expect(same.note()).toMatchObject({ status: "went-back", name: "put-back-running", failed: null });

    // The step that was left does not end: nothing is touched.
    git(root, "pull", "-q", "--ff-only");
    const stuck = cutShort(before, { stepLeft: () => true });
    expect(await run(["start"], stuck.io)).toBe(1);
    expect([stuck.io.execs, stuck.events, stuck.note()?.name]).toEqual([[], [], "step-still-running"]);
  });

  it("stop sees a start that is under way: it waits until there is something to end, and never says that nothing runs", async () => {
    // It builds for a while, and then opens the app.
    const building = copy({ running: false });
    let waited = 0;
    building.io.startRunning = () => waited < 6;
    building.io.sleep = () => {
      if ((waited += 1) === 4) building.io.spawnSupervisor({});
    };
    expect(await run(["stop"], building.io)).toBe(0);
    expect(building.io.out).toMatch(/^Wavesmith is starting\. It is stopped as soon as that is possible\..*\nWavesmith stopped\.\n$/);
    expect(building.events).toEqual(["started build-one at one", "stopped"]);
    // It ends without opening anything.
    let left = 3;
    const failed = copy({ running: false, startRunning: () => left > 0, sleep: () => void (left -= 1) });
    expect(await run(["stop"], failed.io)).toBe(0);
    expect(failed.io.out).toContain("\nWavesmith is not running.\n");
    // It takes longer than any start.
    const stuck = copy({ running: false, startRunning: () => true });
    expect(await run(["stop"], stuck.io)).toBe(1);
    expect(stuck.io.out + stuck.io.err).not.toContain("not running");
    expect(stuck.io.err).toContain("Wavesmith is still starting, so it was not stopped.");
    // The one that is up already is not waited for.
    const up = copy({ startRunning: () => true, sleep: () => { throw new Error("waited"); } });
    up.io.pidAlive = () => false;
    expect(await run(["stop"], up.io)).toBe(0);
    expect(up.events).toEqual(["stopped"]);
  });

  it("stop leaves an update alone, which would open Wavesmith again", async () => {
    for (const running of [true, false]) {
      const { io, events } = copy({ running, updateRunning: () => true });
      expect(await run(["stop"], io)).toBe(1);
      expect(io.out + io.err).toContain("Wavesmith is being updated right now. The update ends by itself, and starts Wavesmith again if it was running.\n");
      expect(events).toEqual([]);
    }
  });

  it("start builds first when the build is older than the files, and names wavesmith update when that fails", async () => {
    const before = head();
    const commit = pulled();
    const starting = (code: number) => {
      const made = copy({ running: false });
      made.io.exec = (command, args) => {
        made.io.execs.push([command, ...args]);
        fs.mkdirSync(here(".next"), { recursive: true });
        if (code === 0) buildAt("build-two", seconds());
        return { code };
      };
      return made;
    };
    const failed = starting(1);
    expect(await run(["start"], failed.io)).toBe(1);
    expect(failed.io.err).toContain("Fix: wavesmith update\n");
    expect([failed.io.spawned, kept.keptCommit(root)]).toEqual([0, before]);
    // And that goes back.
    const back = copy({ fails: "build", running: false });
    expect(await run(["update"], back.io)).toBe(1);
    expect([head(), read(".next/BUILD_ID")]).toEqual([before, "build-one"]);
    const current = starting(0);
    expect(await run(["start"], current.io)).toBe(0);
    expect([current.io.execs, current.events]).toEqual([[], ["started build-one at one"]]);

    git(root, "pull", "-q", "--ff-only");
    const { io, events } = starting(0);
    expect(await run(["start"], io)).toBe(0);
    expect(io.execs).toEqual([["pnpm", "build"]]);
    expect(events).toEqual(["started build-two at two"]);
    // Its packages may still be the old ones, so an update is not done yet. When they fit, it is.
    expect(builtFrom(io)).toEqual({ status: "unknown", commit });
    fs.writeFileSync(here("pnpm-lock.yaml"), "list");
    expect(packagesFit(io)).toBe(false);
    fs.mkdirSync(here("node_modules/.pnpm"), { recursive: true });
    fs.writeFileSync(here("node_modules/.pnpm/lock.yaml"), "list");
    expect(packagesFit(io)).toBe(true);
  });

  it("a build with no note of its commit is judged by the times, and by nothing when they prove nothing", async () => {
    const look = () => builtFrom(copy().io);
    const before = head();
    expect(look()).toEqual({ status: "current", commit: before });
    // Another branch with the same files.
    git(root, "switch", "-q", "-c", "same");
    expect(look()).toEqual({ status: "current", commit: before });
    git(root, "switch", "-q", "main");
    const commit = pulled();
    expect(look()).toEqual({ status: "older", commit: before });
    // Built within the second of the pull, and after it.
    const at = Number(/\{(\d+)\}/.exec(git(root, "log", "-g", "-1", "--date=unix", "--format=%gd", "HEAD"))![1]);
    buildAt("build-two", at + 0.5);
    expect(look()).toEqual({ status: "unknown", commit: null });
    buildAt("build-two", at + 1);
    expect(look()).toEqual({ status: "current", commit });
    // There and back: the packages may be the ones of the other version.
    buildAt("build-one", seconds() - 3600);
    git(root, "reset", "-q", "--keep", before);
    expect(look()).toEqual({ status: "unknown", commit: before });
    // git has forgotten when.
    fs.rmSync(here(".git/logs"), { recursive: true });
    expect(look()).toEqual({ status: "unknown", commit: null });
    const asked = copy().io;
    git(root, "pull", "-q", "--ff-only");
    fs.rmSync(here(".git/logs"), { recursive: true, force: true });
    expect(await run(["update", "--check"], asked)).toBe(0);
    expect(asked.out).toContain("it is not certain that the last update or install finished.\nTo finish it: wavesmith update\n");
    // start does not build on a guess, and update does, once.
    const guess = copy({ running: false });
    expect(await run(["start"], guess.io)).toBe(0);
    expect(guess.io.execs).toEqual([]);
    expect(await run(["update"], copy({ running: false }).io)).toBe(0);
    expect(look()).toEqual({ status: "current", commit });
  });

  it("the note counts for its own build only, and not while the packages change", () => {
    const { io } = copy();
    noteBuild(io, true);
    expect(read(".next/WAVESMITH_BUILT_FROM")).toBe(`${head()}\nbuild-one\n`);
    notePackagesChange(io);
    expect(builtFrom(io)).toEqual({ status: "unknown", commit: head() });
    // The next build does not take it over.
    buildAt("build-two", seconds() - 60);
    expect(builtFrom(io)).toEqual({ status: "current", commit: head() });
  });

  it("while an update replaces the packages, start and status say that Wavesmith is being updated, not unfinished", async () => {
    for (const word of ["status", "start", "open", "doctor"]) {
      const { io } = copy({ running: false, packagesPresent: () => false, updateRunning: () => true });
      expect(await run([word], io), word).toBe(word === "status" ? 0 : 1);
      expect(io.out + io.err, word).toMatch(/^Wavesmith is being updated/);
      expect(io.out + io.err, word).not.toMatch(/missing|install/);
    }
  });

  const started: { pid?: number | undefined }[] = [];
  afterEach(() => {
    for (const { pid } of started.splice(0)) {
      try {
        if (pid) process.kill(-pid, "SIGKILL");
      } catch {
        // Gone.
      }
    }
  });

  it("Control-C ends the wait for a start, with nothing changed, and is held back only from the stop on", async () => {
    const before = head();
    publish({ "app.txt": "two\n" });
    // A start that does not end, as another process.
    const starter = path.join(dir, "cli/main.ts");
    fs.mkdirSync(path.dirname(starter));
    fs.writeFileSync(starter, 'console.log("up"); setTimeout(() => {}, 60000);');
    const node = (...args: string[]) => {
      const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ["ignore", "pipe", "ignore"] });
      started.push(child);
      return child;
    };
    const other = node(starter, "__supervise");
    await new Promise((resolve) => other.stdout.once("data", resolve));
    const state = path.join(dir, "state");
    fs.mkdirSync(lockDir(state), { recursive: true });
    fs.writeFileSync(path.join(lockDir(state), "owner"), JSON.stringify({ pid: other.pid, startedAt: readProcessIdentity(other.pid!)!.startedAt }));
    const update = node("--experimental-strip-types", path.join(process.cwd(), "cli/main.ts"), "update");
    const ended = new Promise((resolve) => update.once("exit", (code, signal) => resolve(signal ?? code)));
    expect(String(await new Promise((resolve) => update.stdout.once("data", resolve)))).toContain("To leave it, press Control-C.");
    process.kill(-update.pid!, "SIGINT");
    expect(await ended).toBe("SIGINT");
    expect([head(), read(".next/BUILD_ID"), readUpdateRecord(fs.readFileSync(updateRecordPath(state), "utf8")), lockIsHeld(updateLockDir(state), readProcessIdentity)]).toEqual([before, "build-one", expect.objectContaining({ status: "running", step: null }), false]);

    const { io, events } = copy();
    io.holdSignals = () => events.push("held");
    expect(await run(["update"], io)).toBe(0);
    expect(events.slice(0, 2)).toEqual(["held", "stopped"]);
    const waits = copy({ songInProgress: async () => true, holdSignals: () => { throw new Error("held"); } });
    publish({ "app.txt": "three\n" });
    expect(await run(["update"], waits.io)).toBe(1);
  }, 30_000);
});

describe("the menu bar app", () => {
  const app = () => path.join(dir, "Applications/Wavesmith.app");
  const program = () => path.join(app(), "Contents/MacOS/Wavesmith");
  function withApp(more: Partial<CliIo> = {}) {
    fs.mkdirSync(path.dirname(program()), { recursive: true });
    fs.writeFileSync(program(), "old");
    publish({ "app.txt": "two\n" });
    const opened: string[] = [];
    const ended: number[] = [];
    let open = true;
    const made = copy({
      programsAt: (file) => (file === program() ? [{ pid: 55, startedAt: "menu" }] : []),
      openApp: (file) => opened.push(file),
      signalOnly: (pid) => {
        ended.push(pid);
        open = false;
      },
      ...more,
    });
    const identity = made.io.processIdentity;
    made.io.processIdentity = (pid) => (pid === 55 ? (open ? { command: program(), startedAt: "menu", executable: program() } : null) : identity(pid));
    const built = () => made.io.execs.filter((step) => step.some((word) => word.endsWith("scripts/build-mac-app.sh"))).length;
    return { ...made, opened, ended, built };
  }

  it("builds the menu bar app again after an update, and opens it again when it was open", async () => {
    const { io, opened, ended, built } = withApp();
    expect(await run(["update"], io)).toBe(0);
    expect(built()).toBe(1);
    // After the build of the app, and with the new version already running.
    expect(io.execs.slice(0, -1)).toEqual(updateCommands());
    expect([ended, opened]).toEqual([[55], [app()]]);
    const closed = withApp({ programsAt: () => [] });
    expect(await run(["update"], closed.io)).toBe(0);
    expect([closed.built(), closed.ended, closed.opened]).toEqual([1, [], []]);
  });

  it("does not close the one that started the update, and builds none where there is none", async () => {
    const from = withApp({ ancestors: () => [54, 55] });
    expect(await run(["update"], from.io)).toBe(0);
    expect([from.built(), from.ended, from.opened]).toEqual([1, [], []]);
    expect(from.io.out).toContain("choose Quit, then open Wavesmith again");
    const linux = withApp({ platform: "linux" });
    expect(await run(["update"], linux.io)).toBe(0);
    const failed = withApp({ command: (name) => ({ ok: name !== "swiftc", version: "1" }) });
    expect(await run(["update"], failed.io)).toBe(0);
    expect(failed.io.out).toContain("because Apple's developer tools are missing. To get them: xcode-select --install\n");
    fs.rmSync(app(), { recursive: true });
    publish({ "app.txt": "three\n" });
    const none = copy();
    expect(await run(["update"], none.io)).toBe(0);
    expect([linux.built(), failed.built(), none.io.execs.length]).toEqual([0, 0, updateCommands().length]);
  });

  it("the installer builds it through the same code, also where there is none yet", async () => {
    const { io, opened, ended, built } = withApp();
    expect(await refreshMenuBar(io, { create: true })).toBe(true);
    expect([built(), ended, opened]).toEqual([1, [55], [app()]]);
    fs.rmSync(app(), { recursive: true });
    const first = copy({ programsAt: () => [] });
    expect(await refreshMenuBar(first.io, { create: true })).toBe(true);
    expect(first.io.execs).toHaveLength(1);
    expect(await refreshMenuBar(copy({ command: () => ({ ok: false, version: "" }) }).io, { create: true })).toBe(false);
  });

  it("says which menu bar app at another place it did not build, and how to", async () => {
    const { io, built } = withApp({ otherMenuBarApps: () => ["/Applications/Wavesmith.app"] });
    expect(await run(["update"], io)).toBe(0);
    expect(io.out).toContain(`The menu bar app in /Applications/Wavesmith.app was not built again`);
    expect(io.out).toContain(`WAVESMITH_APP_DEST='/Applications/Wavesmith.app' '${root}/scripts/build-mac-app.sh'\n`);
    expect(built()).toBe(1);
    fs.rmSync(app(), { recursive: true });
    publish({ "app.txt": "three\n" });
    const none = copy({ otherMenuBarApps: () => ["/Applications/Wavesmith.app"] });
    expect(await run(["update"], none.io)).toBe(0);
    expect(none.io.out).toContain(`because Wavesmith only builds the one in ${app()}, and there is none. To build that one: `);
  });

  it.skipIf(process.platform !== "darwin")("a failed build leaves the app that is there whole", () => {
    withApp();
    // Not below dir: the colon in its name would end the entry in PATH.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ws-swiftc-"));
    const swiftc = (body: string) => fs.writeFileSync(path.join(bin, "swiftc"), `#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\n${body}\n`, { mode: 0o755 });
    const build = () =>
      spawnSync("/bin/bash", [path.join(process.cwd(), "scripts/build-mac-app.sh")], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, WAVESMITH_APP_DEST: app() } });
    swiftc('echo half >"$2"; exit 1');
    expect(build().status).not.toBe(0);
    expect(fs.readFileSync(program(), "utf8")).toBe("old");
    swiftc('echo new >"$2"');
    expect(build().status).toBe(0);
    expect(fs.readFileSync(program(), "utf8")).toBe("new\n");
    expect(fs.statSync(program()).mode & 0o111).toBe(0o111);
    expect(fs.readdirSync(path.dirname(app()))).toEqual(["Wavesmith.app"]);
    fs.rmSync(bin, { recursive: true });
  });
});
