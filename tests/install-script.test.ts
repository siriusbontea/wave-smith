/**
 * The installer must do nothing until the whole file is present, and a
 * stopped setup file must stay readable after the installer exits.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NODE_MIN } from "../cli/doctor.ts";
import { setupState } from "../cli/setup-running.ts";
import { WEIGHT_FILES } from "../cli/weights.ts";
import { waitFor } from "./wait";

const root = process.cwd();

function bash(script: string, home: string) {
  return spawnSync("bash", ["-s"], {
    input: script,
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
}

/** A run that no terminal belongs to, as from a program: opening /dev/tty then fails. `detached` works here, but has no type. */
const withoutTerminal = { detached: true } as object;

/** Runs a command line in a real terminal. Each answer is typed when its question is on screen. */
async function inTerminal(command: string, env: Record<string, string>, answers: [question: string, answer: string][]) {
  const args = process.platform === "darwin" ? ["-q", "/dev/null", "/bin/bash", "-c", command] : ["-qec", command, "/dev/null"];
  // script wants a pipe, and Node gives a socket. cat ends when nothing more is typed.
  const child = spawn("/bin/sh", ["-c", '/bin/cat | { script "$@"; echo "ended with $?."; }', "-", ...args], { env: env as unknown as NodeJS.ProcessEnv });
  const left = [...answers];
  let text = "";
  const heard = (chunk: Buffer) => {
    text += chunk.toString("utf8");
    while (left[0] && text.includes(left[0][0])) child.stdin.write(`${left.shift()![1]}\n`);
    if (/^ended with \d+\.$/m.test(text)) child.stdin.end();
  };
  child.stdout.on("data", heard);
  child.stderr.on("data", heard);
  await new Promise((resolve) => child.once("close", resolve));
  const status = Number(/^ended with (\d+)\.$/m.exec(text)?.[1] ?? -1);
  return { status, text: text.replaceAll("\r", ""), unasked: left.length };
}

describe("install.sh", () => {
  const source = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");

  it("calls main only on the last line", () => {
    const lines = source.trimEnd().split("\n");
    expect(lines[lines.length - 1]).toBe('main "$@"');
    expect(source).not.toMatch(/brew link --overwrite --force/);
    expect(source).toMatch(/--proto '=https' --tlsv1\.2/);
    expect(source).toMatch(/7986efac25016e41eed7e471666140c06f9d97cf/);
    expect(source).not.toMatch(/Homebrew\/install\/HEAD/);
    expect(source).toMatch(/df -Pk/);
    expect(source).toMatch(/free_kb_from_df/);
  });

  it("reads free space from the field before the percent, even when the filesystem name has a space", () => {
    const source = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");
    const start = source.indexOf("# WAVESMITH_DF_BEGIN");
    const end = source.indexOf("# WAVESMITH_DF_END");
    expect(start).toBeGreaterThan(-1);
    const fn = source.slice(start, end);
    const run = (line: string) =>
      spawnSync(
        "bash",
        ["-c", `${fn}\nprintf '%s\\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on' ${JSON.stringify(line)} | free_kb_from_df`],
        { encoding: "utf8" },
      );
    const normal = run("/dev/disk1s1 100 40 60 40% /");
    expect(normal.status).toBe(0);
    expect(normal.stdout.trim()).toBe("60");
    const spaced = run("map auto_home 10 20 30 5% /Volumes/My Disk");
    expect(spaced.status).toBe(0);
    expect(spaced.stdout.trim()).toBe("30");
  });

  it("a truncated installer does nothing", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ws home "));
    const lines = source.trimEnd().split("\n");
    const withoutCall = `${lines.slice(0, -1).join("\n")}\n`;
    const dropped = bash(withoutCall, home);
    expect(dropped.status).toBe(0);
    expect(fs.existsSync(path.join(home, "Wavesmith"))).toBe(false);
    expect(fs.existsSync(path.join(home, ".zprofile"))).toBe(false);
    expect(fs.existsSync(path.join(home, ".bash_profile"))).toBe(false);

    const mid = bash(lines.slice(0, 40).join("\n"), home);
    expect(mid.status).not.toBe(0);
    expect(fs.existsSync(path.join(home, "Wavesmith"))).toBe(false);
    expect(fs.existsSync(path.join(home, ".zprofile"))).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe("install.sh: which folder, and demo mode", () => {
  const source = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");
  const helpers = source.slice(source.indexOf("# WAVESMITH_DEST_BEGIN"), source.indexOf("# WAVESMITH_DEST_END"));
  const env = (extra: Record<string, string>) => {
    const rest = { ...process.env };
    delete rest.WAVESMITH_HOME;
    return { ...rest, ...extra } as NodeJS.ProcessEnv;
  };

  it("works on the copy it is in, also without .git, and WAVESMITH_HOME wins and is said", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ws dest "));
    const copy = path.join(home, "Down loads", "wave-smith-main");
    fs.mkdirSync(path.join(copy, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(copy, "cli"));
    fs.writeFileSync(path.join(copy, "scripts/setup.sh"), "");
    fs.writeFileSync(path.join(copy, "scripts/install.sh"), "");
    fs.writeFileSync(path.join(copy, "cli/main.ts"), "");
    const choose = (file: string, extra: Record<string, string> = {}) =>
      spawnSync("bash", ["-euc", `${helpers}\nchoose_dest "$1"; printf 'DEST=%s' "$DEST"`, "-", file], {
        encoding: "utf8",
        env: env({ HOME: home, ...extra }),
      }).stdout;
    try {
      const script = path.join(copy, "scripts/install.sh");
      // Some other project with a setup.sh of its own.
      expect(choose(script)).toBe(`DEST=${home}/Wavesmith`);
      fs.writeFileSync(path.join(copy, "package.json"), '{\n  "name": "wavesmith"\n}\n');
      expect(choose(script)).toBe(`DEST=${copy}`);
      expect(choose("")).toBe(`DEST=${home}/Wavesmith`);
      const set = choose(script, { WAVESMITH_HOME: "/elsewhere" });
      expect(set).toContain("WAVESMITH_HOME is set, so this works on /elsewhere, not on ");
      expect(set).toMatch(/DEST=\/elsewhere$/);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("refuses a relative folder in WAVESMITH_HOME with a plain message, and never hangs on one", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws rel ")));
    const sh = (script: string, extra: Record<string, string>) =>
      spawnSync("bash", ["-euc", `${helpers}\n${script}`], { cwd: home, encoding: "utf8", timeout: 20_000, env: env({ HOME: home, ...extra }) });
    try {
      for (const [value, whole] of [["Wave2", `${home}/Wave2`], ["~/Music/Wavesmith", `${home}/Music/Wavesmith`], ["~", home], [".", `${home}/.`]] as const) {
        const run = sh('choose_dest "" || exit 1; echo went on', { WAVESMITH_HOME: value });
        expect(run.status, value).toBe(1);
        expect(run.stdout, value).toBe("");
        expect(run.stderr, value).toContain(`WAVESMITH_HOME is ${value}. Write the whole path of the folder`);
        expect(run.stderr, value).toContain(`WAVESMITH_HOME=${whole.replaceAll(" ", "\\ ")}\n`);
      }
      expect(sh('choose_dest ""; printf %s "$DEST"', { WAVESMITH_HOME: "/x/Wave2//" }).stdout).toBe("/x/Wave2");
      expect(sh('choose_dest ""; printf %s "$DEST"', { WAVESMITH_HOME: "/" }).stdout).toBe("/");
      const places: [string, string][] = [
        ["", home], [".", `${home}`], ["/", ""], ["//", ""], ["new", `${home}/new`], ["new/", `${home}/new`], ["a/b/c//", `${home}/a/b/c`],
        ["~/x", `${home}/~/x`], ["/not-there", "/not-there"], ["/not-there/x/", "/not-there/x"],
      ];
      for (const [value, place] of places) {
        const run = sh('real_place "$VALUE"', { VALUE: value });
        expect(run.signal, `"${value}"`).toBeNull();
        expect(run.stdout.trim(), `"${value}"`).toBe(place);
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("stays in demo mode until its line is deleted, and never for a line set by hand", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws-demo-"));
    const file = path.join(dir, ".env");
    const sh = (script: string) => spawnSync("bash", ["-euc", `${helpers}\n${script}`, "-", file], { encoding: "utf8" });
    try {
      fs.writeFileSync(file, "PORT=3000\nMOCK_ENGINE=1\n");
      expect(sh('keeps_demo "$1"').status).not.toBe(0);
      expect(sh('set_demo "$1"; set_demo "$1"').status).toBe(0);
      const text = fs.readFileSync(file, "utf8");
      expect(text).toContain("PORT=3000\n");
      expect(text.match(/^MOCK_ENGINE=1$/gm)).toHaveLength(1);
      expect(sh('keeps_demo "$1"').status).toBe(0);
      fs.writeFileSync(file, text.replace("MOCK_ENGINE=1\n", ""));
      expect(sh('keeps_demo "$1"').status).not.toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("which Node", () => {
  const between = (file: string) => {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    return text.slice(text.indexOf("# WAVESMITH_NODE_BEGIN"), text.indexOf("# WAVESMITH_NODE_END"));
  };

  it("old Node first: the installer, the scripts and doctor have one rule", () => {
    expect(between("scripts/use-node.sh").length).toBeGreaterThan(500);
    expect(between("scripts/install.sh")).toBe(between("scripts/use-node.sh"));
    expect(between("scripts/use-node.sh")).toContain(`WAVESMITH_NODE_MIN="${NODE_MIN}"`);
    for (const file of ["wavesmith", "start.sh", "dev.sh", "setup.sh", "setup-ui.sh"]) {
      expect(fs.readFileSync(path.join(root, "scripts", file), "utf8"), file).toContain('wavesmith_need_node "$ROOT" || exit 1');
    }
    const atLeast = (have: string) => spawnSync("bash", ["-uc", `${between("scripts/use-node.sh")}\nwavesmith_at_least "$1" 22.13`, "-", have]).status === 0;
    expect(["v22.13.0", "v22.24.0", "v26.0.0"].map(atLeast)).toEqual([true, true, true]);
    expect(["v22.12.9", "v22.9.0", "v20.9.0", "", "it broke"].map(atLeast)).toEqual([false, false, false, false, false]);
  });

  /** The launcher as Linux runs it, so that no Homebrew of this computer takes part. */
  function launcher(nodes: Record<string, string>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws node "));
    const add = (folder: string, name: string, body: string) => {
      fs.mkdirSync(path.join(dir, folder), { recursive: true });
      fs.writeFileSync(path.join(dir, folder, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    };
    add("sys", "uname", "echo Linux");
    for (const [folder, version] of Object.entries(nodes)) {
      add(folder, "node", `if [ "$1" = --version ]; then echo ${version}; else echo "ran ${folder} $(command -v node)"; fi`);
    }
    // The launcher puts folders of its own first. The home folder's is the only one both systems have.
    const run = spawnSync("bash", [path.join(root, "scripts/wavesmith"), "help"], {
      encoding: "utf8",
      env: { HOME: dir, PATH: [...["sys", ...Object.keys(nodes)].map((folder) => path.join(dir, folder)), "/usr/bin", "/bin"].join(":") } as unknown as NodeJS.ProcessEnv,
    });
    fs.rmSync(dir, { recursive: true, force: true });
    return run;
  }

  it("old Node first: the launcher uses the newer one behind it, for everything it starts too", () => {
    const run = launcher({ ".local/share/wavesmith/bin": "v20.9.0", ".local/bin": "v22.13.1" });
    // A Homebrew Node of this computer may come before the second one. It is new enough or passed over.
    expect(run.status).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).not.toContain("ran .local/share");
  });

  it("old Node first and nothing else: says what to do", () => {
    const helper = path.join(root, "scripts/use-node.sh");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws node "));
    fs.writeFileSync(path.join(dir, "node"), "#!/bin/sh\necho v20.9.0\n", { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "uname"), "#!/bin/sh\necho Linux\n", { mode: 0o755 });
    const run = spawnSync("/bin/bash", ["-c", 'set -euo pipefail; source "$1"; wavesmith_need_node "/w x" || exit 1', "-", helper], {
      encoding: "utf8",
      env: { HOME: dir, PATH: dir } as unknown as NodeJS.ProcessEnv,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`Wavesmith needs Node.js ${NODE_MIN} or newer.\nFound only an older one: ${dir}/node (v20.9.0)\n`);
    expect(run.stderr).toContain("cd /w\\ x && ./scripts/install.sh");
    // The one behind it on PATH is found, and put first.
    const newer = path.join(dir, "newer");
    fs.mkdirSync(newer);
    fs.writeFileSync(path.join(newer, "node"), "#!/bin/sh\necho v24.1.0\n", { mode: 0o755 });
    const found = spawnSync("/bin/bash", ["-c", 'set -euo pipefail; source "$1"; wavesmith_need_node /w; node --version; command -v node', "-", helper], {
      encoding: "utf8",
      env: { HOME: dir, PATH: `${dir}:${newer}` } as unknown as NodeJS.ProcessEnv,
    });
    expect(found.stdout).toBe(`v24.1.0\n${newer}/node\n`);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("install.sh on Linux, with every other program replaced by a stand-in", () => {
  interface Run {
    system?: "Linux" | "Darwin";
    args?: string[];
    /** Makes files in the temporary home first. */
    setUp?: (home: string) => void;
    /** Runs it in a terminal, and types these. Without it there is no terminal at all. */
    answers?: [question: string, answer: string][];
    /** Looks at the temporary home before it goes. */
    keep?: (home: string) => void;
  }

  /** Only these programs exist. It is piped, as with curl, so its folder is inside the temporary home. */
  async function install(programs: Record<string, string>, extra: (home: string) => Record<string, string> = () => ({}), { system = "Linux", args = ["--demo"], setUp, answers, keep }: Run = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ws linux "));
    const bin = path.join(home, "bin");
    fs.mkdirSync(bin);
    for (const name of ["awk", "basename", "cat", "dirname", "grep", "gzip", "head", "ln", "mkdir", "mktemp", "mv", "readlink", "rm", "sed", "tail", "tar"]) {
      const real = ["/bin", "/usr/bin"].map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file));
      if (real) fs.symlinkSync(real, path.join(bin, name));
    }
    for (const [name, body] of Object.entries({ uname: `if [ "$1" = -m ]; then echo x86_64; else echo ${system}; fi`, ...programs })) {
      fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    setUp?.(home);
    const before = new Set(fs.readdirSync(home, { recursive: true, encoding: "utf8" }));
    const env = { HOME: home, PATH: bin, ...extra(home) };
    const file = path.join(root, "scripts/install.sh");
    let run: { status: number | null; text: string; unasked?: number };
    if (answers) {
      run = await inTerminal(`PATH='${bin}'; /bin/cat '${file}' | /bin/bash -s -- ${args.join(" ")}`, { ...env, PATH: "/usr/bin:/bin" }, answers);
    } else {
      const ran = spawnSync("/bin/bash", ["-s", "--", ...args], {
        ...withoutTerminal,
        input: fs.readFileSync(file, "utf8"),
        encoding: "utf8",
        env: env as unknown as NodeJS.ProcessEnv,
      });
      run = { status: ran.status, text: ran.stdout + ran.stderr };
    }
    const left = fs.readdirSync(home, { recursive: true, encoding: "utf8" }).filter((name) => !before.has(name));
    const read = (name: string) => (left.includes(name) ? fs.readFileSync(path.join(home, name), "utf8") : null);
    const progress = read("other/songs/setup-progress.json");
    keep?.(home);
    fs.rmSync(home, { recursive: true, force: true });
    return { ...run, left, progress };
  }

  it("names the exact line when it may not install packages, and changes nothing", async () => {
    const refused = await install({ "apt-get": "echo ran; exit 1", sudo: "exit 1" });
    expect(refused.status).toBe(1);
    expect(refused.text).toContain("\n     sudo apt-get update && sudo apt-get install -y curl ca-certificates git\n");
    expect(refused.text).not.toContain("ran");
    expect(refused.left).toEqual([]);
    const other = await install({});
    expect(other.status).toBe(1);
    expect(other.text).toContain("Install them with your system's package manager");
    expect(other.left).toEqual([]);
  });

  it("refuses a kept folder inside the folders of its own, and a copy in them, before it changes anything", async () => {
    const own = [".local/share/wavesmith", ".local/share/wavesmith/data", ".local/state/wavesmith/x"];
    for (const [key, place] of [...own.map((dir) => ["DATA_DIR", dir]), ["ENGINE_DIR", own[1]], ["WAVESMITH_HOME", own[1]]] as [string, string][]) {
      const refused = await install({ curl: "echo ran", git: "echo ran" }, (home) => ({ [key]: path.join(home, place) }));
      expect(refused.status, `${key} ${place}`).toBe(1);
      expect(refused.text, `${key} ${place}`).toContain("That folder is for the tools and the log of Wavesmith, and uninstall removes Wavesmith's own files in it.");
      expect(refused.text).not.toContain("ran");
      expect(refused.left).toEqual([]);
    }
  });

  it("does not use a download whose checksum is wrong, and leaves none of it", async () => {
    const curl = `for last; do :; done
while [ "$1" != -o ]; do shift; done
case "$last" in
  */SHASUMS256.txt) echo "${"0".repeat(64)}  node-v22.24.0-linux-x64.tar.gz" >"$2" ;;
  *) echo not-node >"$2" ;;
esac`;
    const bad = await install({ curl, git: "exit 0", sha256sum: `echo "${"1".repeat(64)}  -"` });
    expect(bad.status).toBe(1);
    expect(bad.text).toContain("A download was damaged or changed on the way (node-v22.24.0-linux-x64.tar.gz), so it was not used.");
    expect(bad.left.filter((name) => /node|download/.test(name))).toEqual([]);
  });

  /**
   * A demo copy, up to the end. Its command is a stand-in that is running until it is stopped, and `calls`
   * has what was asked of it and of git and pnpm, in order.
   */
  async function overCopy({ system, leftPort = "", json = true, first = "running", stop = "", build = "exit 0", song = false, busy }: { system: "Linux" | "Darwin"; leftPort?: string; json?: boolean; first?: string; stop?: string; build?: string; song?: boolean; busy?: string | null }) {
    let calls: string[] = [];
    let keptBuild = true;
    let namesPort: string | null = null;
    const portFile = system === "Darwin" ? "Library/Application Support/Wavesmith/installer-port" : ".local/state/wavesmith/installer-port";
    const log = (name: string, more = "exit 0") => `echo "${name} $*" >>"$HOME/calls"\n${more}`;
    const ran = await install(
      {
        ...Object.fromEntries(["ffmpeg", "ffprobe", "chmod", "sleep", "uv", "python3.12"].map((name) => [name, "exit 0"])),
        curl: `case "$*" in *127.0.0.1:3183/api/jobs) echo '{"jobs":[{"id":"1","status":"${song ? "queued" : "succeeded"}"}]}' ;; esac`,
        brew: 'case "$1" in --version) echo "Homebrew 1" ;; --prefix) echo /nowhere ;; *) exit 1 ;; esac',
        git: log("git", 'case "$*" in *pull*) echo pulled >"$HOME/pulled" ;; esac'),
        df: 'echo "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "/dev/x 9 9 99999999 5% /"',
      },
      undefined,
      {
        system,
        setUp: (home) => {
          const put = (name: string, text = "#!/bin/sh\nexit 0\n") => {
            fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
            fs.writeFileSync(path.join(home, name), text, { mode: 0o755 });
          };
          // The installer puts this folder before all others, also before Homebrew's own.
          const tools = path.join(home, ".local/share/wavesmith/bin");
          fs.mkdirSync(tools, { recursive: true });
          fs.symlinkSync(process.execPath, path.join(tools, "node"));
          for (const name of ["git", "brew"]) fs.copyFileSync(path.join(home, "bin", name), path.join(tools, name));
          const version = /PNPM_VERSION="([\d.]+)"/.exec(fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8"))![1];
          const pnpm = `#!/bin/sh\n${log("pnpm", `case "$1" in build) ${build} ;; esac`)}\n`;
          put(`.local/share/wavesmith/pnpm-${version}/bin/pnpm.mjs`, pnpm);
          put("bin/pnpm", pnpm);
          put(".local/bin/pnpm", pnpm);
          put("Wavesmith/package.json", '{\n  "name": "wavesmith"\n}\n');
          fs.cpSync(path.join(root, "cli"), path.join(home, "Wavesmith/cli"), { recursive: true });
          fs.mkdirSync(path.join(home, "Wavesmith/.git"));
          put("Wavesmith/node_modules/better-sqlite3/index.js", "module.exports = function () {};");
          for (const name of ["setup-ui.sh", "setup.sh", "install.sh", "wavesmith-login.sh", "build-mac-app.sh", "mark-setup-stopped.sh"]) put(`Wavesmith/scripts/${name}`);
          put("Wavesmith/.env", "PORT=3000\n");
          put("state", first);
          if (leftPort) put(portFile, `${leftPort}\n`);
          put("Wavesmith/.next-before-update/BUILD_ID", "old");
          put(
            "Wavesmith/scripts/wavesmith",
            `#!/bin/sh
state="$(cat "$HOME/state")"
[ "$state" = hidden ] && { [ -e "$HOME/pulled" ] && state=older || state=stopped; }
case "$*" in
  "status --json") port=3183; [ "$state" = stopped ] && port=3000; ${json ? `echo '{"state":"'$state'","port":'$port'${busy === undefined ? "" : `,"busy":${JSON.stringify(busy)}`}}'` : 'echo "Unknown option: --json"; exit 1'} ;;
  status) case "$state" in running) echo "Wavesmith is running."; echo "App    http://127.0.0.1:3183" ;; lost) echo "A Wavesmith is running on port 3000, but the record of it is gone, so wavesmith stop can't end it." ;; stopped) echo "Wavesmith is not running." ;; *) echo "$state" ;; esac ;;
  stop) echo "wavesmith stop" >>"$HOME/calls"; ${stop || 'echo stopped >"$HOME/state"; echo "Wavesmith stopped."'} ;;
  __menu-bar) echo "wavesmith menu bar" >>"$HOME/calls" ;;
  __built) echo "note: built" >>"$HOME/calls" ;;
  __packages-change) echo "note: packages change" >>"$HOME/calls" ;;
  start) echo "wavesmith start on \${PORT:-the usual port}" >>"$HOME/calls" ;;
esac
`,
          );
        },
        keep: (home) => {
          keptBuild = fs.existsSync(path.join(home, "Wavesmith/.next-before-update"));
          namesPort = fs.existsSync(path.join(home, portFile)) ? fs.readFileSync(path.join(home, portFile), "utf8").trim() : null;
          calls = fs.existsSync(path.join(home, "calls")) ? fs.readFileSync(path.join(home, "calls"), "utf8").trim().split("\n") : [];
        },
      },
    );
    return { ...ran, keptBuild, namesPort: namesPort as string | null, calls: calls.filter((line) => line !== "pnpm --version").map((line) => line.replace(/^(git) -C \S.*Wavesmith /, "$1 ")) };
  }

  it.each(["Darwin", "Linux"] as const)("the installer stops a running Wavesmith itself, before it changes its files (%s)", async (system) => {
    const cases = [
      { first: "running" },
      { first: "older" },
      // An older command, which knows words only.
      { first: "running", json: false },
      { first: "An older Wavesmith is running.", json: false },
    ];
    for (const more of cases) {
      const done = await overCopy({ system, ...more });
      expect(done.status, done.text).toBe(0);
      expect(done.calls[0]).toBe("wavesmith stop");
      expect(done.calls).toContain("git pull --ff-only");
      expect(done.text).toContain("==> Stopping Wavesmith\n");
      expect(done.text).toContain("Wavesmith is installed, and it is running again.");
      expect(done.text).not.toMatch(/Type wavesmith stop|type there/);
    }
    // One that only the new command sees.
    const hidden = await overCopy({ system, first: "hidden" });
    expect(hidden.status, hidden.text).toBe(0);
    expect(hidden.calls.indexOf("wavesmith stop")).toBeGreaterThan(hidden.calls.indexOf("git pull --ff-only"));
    expect(hidden.calls.indexOf("wavesmith stop")).toBeLessThan(hidden.calls.findIndex((call) => call.startsWith("pnpm")));
  }, 60_000);

  it.each(["Darwin", "Linux"] as const)("the installer starts it again at the end, where it comes back on its own port, and only when it was running (%s)", async (system) => {
    const done = await overCopy({ system });
    expect(done.calls.at(-1)).toBe("wavesmith start on 3183");
    const words = await overCopy({ system, json: false });
    expect(words.calls.at(-1)).toBe("wavesmith start on 3183");
    expect(done.calls.slice(-3, -1)).toEqual(["pnpm build", "note: built"]);
    // Until the build is noted, the one that is there does not count as up to date.
    const change = done.calls.indexOf("note: packages change");
    expect(change).toBeGreaterThan(done.calls.indexOf("git pull --ff-only"));
    expect(change).toBeLessThan(done.calls.findIndex((call) => call.startsWith("pnpm")));
    const still = await overCopy({ system, first: "stopped" });
    expect(still.status, still.text).toBe(0);
    // One that is open is closed and opened again by the command, as in an update.
    expect(still.calls.filter((call) => call.startsWith("wavesmith"))).toEqual(system === "Darwin" ? ["wavesmith menu bar"] : []);
    expect(still.text).toContain("  wavesmith start\n");
    const broken = await overCopy({ system, build: "exit 1" });
    // The build of a cut-short update is the way back until there is a new one.
    expect([broken.status, broken.keptBuild, still.keptBuild]).toEqual([1, true, false]);
    expect(broken.text).toContain("Wavesmith was stopped for this and is not running now. When the problem is solved, run the installer again, then type: PORT=3183 wavesmith start\n");
    expect(broken.calls).not.toContain("note: built");
    // The next run finds it stopped, and names the port that this one left.
    expect([broken.namesPort, done.namesPort]).toEqual(["3183", null]);
    const next = await overCopy({ system, first: "stopped", leftPort: "3183" });
    expect(next.text).toContain("  PORT=3183 wavesmith start\n\nThat opens http://127.0.0.1:3183 when the app is ready.\n");
    expect(next.namesPort).toBeNull();
    expect(still.text).toContain("That opens http://127.0.0.1:3000 when the app is ready.\n");
  }, 60_000);

  it("the installer asks about a download, a setup and a song before it stops a copy", async () => {
    for (const [busy, words] of [
      ["download", "Wavesmith is downloading a model right now, so it was left running."],
      ["setup", "Another installation of Wavesmith is under way"],
      ["song", "Wavesmith is making a song right now, so it was left running."],
      ["busy", "Wavesmith is busy and does not answer, so it was left running."],
    ] as const) {
      const done = await overCopy({ system: "Linux", busy });
      expect(done.status, busy).not.toBe(0);
      expect(done.text).toContain(words);
      expect(done.calls, busy).toEqual([]);
    }
    // Nothing of that, or a setup that can't be judged, for which the installer is the way on.
    for (const busy of [null, "setup-unsure"]) {
      const done = await overCopy({ system: "Linux", busy });
      expect(done.status, done.text).toBe(0);
      expect(done.calls[0]).toBe("wavesmith stop");
    }
  }, 60_000);

  it.each(["Darwin", "Linux"] as const)("the installer refuses when that copy could not be stopped, with its words, and changes nothing (%s)", async (system) => {
    const words = 'echo "The Wavesmith on port 3183 has not ended yet." >&2';
    const cases = [
      { first: "running", stop: `${words}; exit 1` },
      // Says that it did, and is still there.
      { first: "running", stop: words },
      { first: "Wavesmith may still be running.", json: false, stop: `${words}; exit 1` },
      { first: "lost", json: false, stop: `${words}; exit 1` },
    ];
    for (const more of cases) {
      const refused = await overCopy({ system, ...more });
      expect(refused.status).toBe(1);
      expect(refused.text).toContain(
        `The Wavesmith on port 3183 has not ended yet.\n❌ ${more.first === "running" ? "Wavesmith is running and could not be stopped" : "It is not certain whether this Wavesmith is running"}, so its files were left as they are.`,
      );
      expect(refused.text).not.toContain("Setup did not finish");
      expect(refused.calls).toEqual(["wavesmith stop"]);
    }
    const updating = await overCopy({ system, first: "updating" });
    expect([updating.status, updating.calls]).toEqual([1, []]);
    expect(updating.text).toContain("Wavesmith is being updated right now.");
  }, 60_000);

  it.each(["Darwin", "Linux"] as const)("the installer waits while a song is being made, and stops nothing (%s)", async (system) => {
    for (const more of [{}, { json: false }, { first: "older" }]) {
      const waits = await overCopy({ system, song: true, ...more });
      expect([waits.status, waits.calls]).toEqual([1, []]);
      expect(waits.text).toContain("❌ Wavesmith is making a song right now, so it was left running. When the song is done, run the installer again.\n   To end it now, and lose that song, type wavesmith stop first.\n");
      expect(waits.text).not.toContain("Setup did not finish");
    }
  }, 60_000);

  it("on Linux says that the engine was never run there, and asks first when there is a terminal", async () => {
    const git = "exit 0";
    const notice = "Nobody has run the music engine on Linux yet.";
    const question = "Download the music engine now? [y/N]";
    const goesOn = "These programs are missing: ";
    // The programs that are missing end each run here. Nothing is downloaded.
    const silent = await install({ git }, undefined, { args: [] });
    expect(silent.text).toContain(notice);
    expect(silent.text).toContain("run the installer with --demo");
    expect(silent.text).not.toContain(question);
    expect(silent.text.indexOf(goesOn)).toBeGreaterThan(silent.text.indexOf(notice));
    for (const answer of ["n", "", "what"]) {
      const no = await install({ git }, undefined, { args: [], answers: [[question, answer]] });
      expect(no, answer).toMatchObject({ status: 1, unasked: 0, left: [] });
      expect(no.text, answer).toContain("Nothing was downloaded, and nothing was changed.");
      expect(no.text, answer).not.toContain(goesOn);
    }
    const yes = await install({ git }, undefined, { args: [], answers: [[question, "y"]] });
    expect(yes.unasked).toBe(0);
    expect(yes.text).toContain(goesOn);
    const demo = await install({ git });
    expect(demo.text).not.toContain(notice);
    // With the models on disk nothing large is left to decide.
    const there = await install({ git }, undefined, {
      args: [],
      setUp: (home) => {
        for (const model of ["acestep-v15-turbo", "acestep-v15-base"]) {
          const dir = path.join(home, "Wavesmith/engine/ACE-Step-1.5/checkpoints", model);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, "model.safetensors"), "");
        }
      },
    });
    expect(there.text).toContain(goesOn);
    expect(there.text).not.toContain(notice);
  }, 60_000);

  it("custom folders in .env: the models are looked up there, the space on that disk, and the setup note is written there", async () => {
    const attempt = (withModels: boolean) =>
      install(
        {
          ...Object.fromEntries(["curl", "ffmpeg", "ffprobe", "git", "chmod", "sleep", "seq", "uv"].map((name) => [name, "exit 0"])),
          // 10 GB free on the disk of the engine, 4 GB everywhere else.
          df: 'for last; do :; done; case "$last" in */other*) free=10485760 ;; *) free=4194304 ;; esac\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "/dev/x 9 9 $free 5% /"',
        },
        undefined,
        {
          args: [],
          setUp: (home) => {
            const put = (name: string, text = "", mode = 0o755) => {
              fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
              fs.writeFileSync(path.join(home, name), text, { mode });
            };
            fs.symlinkSync(process.execPath, path.join(home, "bin/node"));
            const version = /PNPM_VERSION="([\d.]+)"/.exec(fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8"))![1];
            put(`.local/share/wavesmith/pnpm-${version}/bin/pnpm.mjs`, "#!/bin/sh\nexit 0\n");
            put("Wavesmith/package.json", '{\n  "name": "wavesmith"\n}\n');
            fs.cpSync(path.join(root, "cli"), path.join(home, "Wavesmith/cli"), { recursive: true });
            put("Wavesmith/node_modules/better-sqlite3/index.js", "module.exports = function () {};");
            put("Wavesmith/scripts/wavesmith", "#!/bin/sh\necho Wavesmith is not running.\n");
            // The setup page does not open, and setup itself ends the run.
            for (const name of ["setup-ui.sh", "setup.sh"]) put(`Wavesmith/scripts/${name}`, "#!/bin/sh\nexit 3\n");
            for (const name of ["install.sh", "wavesmith-login.sh", "build-mac-app.sh", "mark-setup-stopped.sh"]) put(`Wavesmith/scripts/${name}`);
            put("Wavesmith/.env", `ENGINE_DIR=${home}/other/engine\nDATA_DIR="${home}/other/songs"\n`);
            fs.mkdirSync(path.join(home, "other"));
            if (withModels) {
              for (const model of ["acestep-v15-turbo", "acestep-v15-base"]) put(`other/engine/checkpoints/${model}/model.safetensors`);
            }
          },
        },
      );
    const first = await attempt(false);
    expect(first.status).toBe(1);
    expect(first.text).toContain("Nobody has run the music engine on Linux yet.");
    expect(first.text).toMatch(/has about 10 GB free in \S.*\/other\. Wavesmith needs about 25 GB\./);
    expect(first.progress).toBeNull();
    const again = await attempt(true);
    expect(again.text).not.toContain("Nobody has run the music engine");
    expect(again.status, again.text).toBe(3);
    expect(again.text).toContain("About 4 GB free\n   About 10 GB free\n");
    expect(JSON.parse(again.progress ?? "null")).toMatchObject({ running: true, message: "Installing the music engine. The first download is about 15 GB of models, in two parts." });
    expect(again.left.filter((name) => name.startsWith("Wavesmith/data"))).toEqual([]);
  }, 60_000);
});

describe("install.sh on a Mac without Homebrew, with stand-ins for sudo, brew, id and curl", () => {
  const source = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");
  const places = "BREW_PLACES=(/opt/homebrew/bin/brew /usr/local/bin/brew)";
  const block = source.slice(source.indexOf("# WAVESMITH_BREW_BEGIN"), source.indexOf("# WAVESMITH_BREW_END"));
  const OWN_LINE = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/7986efac25016e41eed7e471666140c06f9d97cf/install.sh)"';

  /**
   * The installer's own functions, piped into bash as with curl. This Mac may have a real Homebrew, so the
   * place where they look for one is replaced. `password`: what the person types at each question.
   */
  async function getHomebrew({ admin = true, password, brew = "missing", homebrew = "works" }: { admin?: boolean; password?: string[]; brew?: "missing" | "on PATH" | "in its place"; homebrew?: "works" | "fails" | "no download" }) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ws brew "));
    const bin = path.join(home, "bin");
    const calls = path.join(home, "calls");
    const program = (dir: string, name: string, body: string) => {
      fs.mkdirSync(path.join(home, dir), { recursive: true });
      fs.writeFileSync(path.join(home, dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    };
    fs.writeFileSync(calls, "");
    // Like sudo: -n never asks. A password is asked for three times, and then remembered until -k.
    program(
      "bin",
      "sudo",
      `echo "sudo $*" >>'${calls}'
case "$1" in
  -n) [ -f '${home}/remembered' ]; exit ;;
  -k) rm -f '${home}/remembered'; exit 0 ;;
esac
for try in 1 2 3; do
  printf 'Password %s:' $try
  IFS= read -r typed || exit 1
  if [ "$typed" = right ]; then : >'${home}/remembered'; exit 0; fi
  echo 'Sorry, try again.'
done
exit 1`,
    );
    program("bin", "id", `echo "staff everyone${admin ? " admin" : " _lpadmin"}"`);
    // What it downloads: an installer that, like Homebrew's, needs sudo without a question.
    program(
      "bin",
      "curl",
      homebrew === "no download"
        ? "exit 6"
        : `echo 'echo "homebrew NONINTERACTIVE=$NONINTERACTIVE" >>"${calls}"; sudo -n true || { echo "Insufficient permissions"; exit 1; }'
${homebrew === "fails" ? "echo 'exit 4'" : `echo 'mkdir -p "${home}/brewed"; cp "${home}/brew-program" "${home}/brewed/brew"'`}`,
    );
    program(".", "brew-program", `echo "export PATH='${home}/brewed:$PATH'"`);
    if (brew === "on PATH") program("bin", "brew", "exit 0");
    if (brew === "in its place") program("brewed", "brew", `echo "export PATH='${home}/brewed:$PATH'"`);
    const script = path.join(home, "script");
    fs.writeFileSync(
      script,
      `set -euo pipefail\n${block.replace(places, `BREW_PLACES=('${home}/brewed/brew')`)}\nif ! find_brew; then install_brew || exit 1; fi\necho "went on with $(command -v brew)"\n`,
    );
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` };
    try {
      let run: { status: number | null; text: string; unasked?: number };
      if (password) {
        run = await inTerminal(`/bin/cat '${script}' | /bin/bash -s`, env, password.map((typed, i) => [`Password ${i + 1}:`, typed]));
      } else {
        const ran = spawnSync("/bin/bash", ["-s"], { ...withoutTerminal, input: fs.readFileSync(script), encoding: "utf8", env: env as unknown as NodeJS.ProcessEnv });
        run = { status: ran.status, text: ran.stdout + ran.stderr };
      }
      return { ...run, home, calls: fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean), remembered: fs.existsSync(path.join(home, "remembered")) };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  it("without Homebrew, piped in a terminal: says why, asks there, and forgets the password afterwards", async () => {
    expect(block).toContain(places);
    expect(source).toContain("if ! find_brew; then\n      step \"Installing Homebrew from the official installer\"\n      install_brew || exit 1\n    fi\n");
    const run = await getHomebrew({ password: ["right"] });
    expect(run.status, run.text).toBe(0);
    expect(run.text.indexOf("macOS needs your password")).toBeGreaterThan(-1);
    expect(run.text.indexOf("macOS needs your password")).toBeLessThan(run.text.indexOf("Password 1:"));
    expect(run.text).toContain(`went on with ${run.home}/brewed/brew`);
    expect(run.calls).toEqual(["sudo -n true", "sudo -v", "homebrew NONINTERACTIVE=1", "sudo -n true", "sudo -k"]);
    expect(run.remembered).toBe(false);
  });

  it("without Homebrew and without a terminal: names Homebrew's own line, and starts nothing", async () => {
    const run = await getHomebrew({});
    expect(run.status).toBe(1);
    expect(run.text).toContain(`\n     ${OWN_LINE}\n`);
    expect(run.text).toContain("Then run the Wavesmith installer again.\nNothing was changed.");
    expect(run.calls).toEqual(["sudo -n true"]);
  });

  it("without Homebrew, and not an administrator: says so, and asks for no password", async () => {
    for (const password of [undefined, ["right"]]) {
      const run = await getHomebrew({ admin: false, password });
      expect(run.status).toBe(1);
      expect(run.text).toContain("only an administrator can install it. This account is not one.");
      expect(run.text).not.toContain("Password");
      expect(run.calls).toEqual(["sudo -n true"]);
    }
  });

  it("without Homebrew, and a wrong password: installs nothing, and says how to go on", async () => {
    const run = await getHomebrew({ password: ["wrong", "wrong", "wrong"] });
    expect(run).toMatchObject({ status: 1, unasked: 0 });
    expect(run.text).toContain("macOS did not accept a password, so Homebrew was not installed. Nothing was changed.");
    expect(run.text).toContain(OWN_LINE);
    expect(run.calls).toEqual(["sudo -n true", "sudo -v"]);
    const second = await getHomebrew({ password: ["wrong", "right"] });
    expect(second.status).toBe(0);
  });

  it("without Homebrew, when its installer fails or cannot be downloaded: stops, and forgets the password", async () => {
    const failed = await getHomebrew({ password: ["right"], homebrew: "fails" });
    expect(failed).toMatchObject({ status: 1, remembered: false });
    expect(failed.text).toContain("Homebrew could not be installed. The lines above say why.");
    const offline = await getHomebrew({ password: ["right"], homebrew: "no download" });
    expect(offline).toMatchObject({ status: 1, remembered: false });
    expect(offline.text).toContain("Could not download Homebrew's installer.");
  });

  it("with Homebrew there, nothing is asked and sudo is not touched", async () => {
    for (const brew of ["on PATH", "in its place"] as const) {
      const run = await getHomebrew({ brew });
      expect(run.status, run.text).toBe(0);
      expect(run.text).toMatch(/^went on with /);
      expect(run.calls).toEqual([]);
    }
  });
});

describe("install.sh: a kept folder named in .env", () => {
  const source = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8");
  const helpers = source.slice(source.indexOf("# WAVESMITH_DEST_BEGIN"), source.indexOf("# WAVESMITH_NODE_END"));

  it("a kept folder is found through quotes, a relative path and a link", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws env ")));
    const copy = path.join(home, "Wavesmith");
    fs.mkdirSync(copy);
    fs.symlinkSync(path.join(root, "cli"), path.join(copy, "cli"));
    fs.mkdirSync(path.join(home, ".local/share/wavesmith"), { recursive: true });
    fs.symlinkSync(path.join(home, ".local/share/wavesmith"), path.join(home, "link"));
    const refuses = (line: string) => {
      fs.writeFileSync(path.join(copy, ".env"), `PORT=3000\n${line}\n`);
      return spawnSync("bash", ["-euo", "pipefail", "-c", `${helpers}\nDEST="$1"; in_own_folder`, "-", copy], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: home } as unknown as NodeJS.ProcessEnv,
      });
    };
    try {
      for (const line of [`DATA_DIR="${home}/.local/share/wavesmith/data"`, "DATA_DIR=../.local/share/wavesmith", `export DATA_DIR = ${home}/.local/share/wavesmith/data # songs`, "DATA_DIR=$HOME/.local/state/wavesmith", `ENGINE_DIR='${home}/link/engine'  `]) {
        const run = refuses(line);
        expect(run.status, line).toBe(0);
        expect(run.stdout, line).toContain(`Change ${/[A-Z]+_DIR/.exec(line)?.[0]} in ${copy}/.env`);
      }
      const tilde = refuses("export DATA_DIR=~/songs");
      expect(tilde.status).toBe(0);
      expect(tilde.stdout).toContain("Fix: write the whole path");
      for (const line of ["", "#DATA_DIR=./data", `DATA_DIR=${home}/.local/share/wavesmith-songs`, `DATA_DIR=${home}/Wavesmith-files`]) {
        const run = refuses(line);
        expect(run.status, line).toBe(1);
        expect(run.stdout + run.stderr, line).toBe("");
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
    // Ten shells, each of which starts Node. On a busy computer that took 7 seconds.
  }, 30_000);
});

describe("no usage reports from Next.js", () => {
  it("is switched off by the app's own settings, and by the installer and every script that starts it", async () => {
    const before = process.env.NEXT_TELEMETRY_DISABLED;
    try {
      delete process.env.NEXT_TELEMETRY_DISABLED;
      vi.resetModules();
      await import("../next.config.ts");
      expect(process.env.NEXT_TELEMETRY_DISABLED).toBe("1");
    } finally {
      if (before === undefined) delete process.env.NEXT_TELEMETRY_DISABLED;
      else process.env.NEXT_TELEMETRY_DISABLED = before;
    }
    const sourced = spawnSync("bash", ["-c", 'source scripts/use-node.sh; printenv NEXT_TELEMETRY_DISABLED'], {
      cwd: root,
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: process.env.PATH },
    });
    expect(sourced.stdout).toBe("1\n");
    // The scripts that end up in "next": each one sources use-node.sh, or says it itself.
    for (const file of ["wavesmith", "setup-ui.sh", "start.sh", "dev.sh", "setup.sh", "install.sh"]) {
      const text = fs.readFileSync(path.join(root, "scripts", file), "utf8");
      expect(text, file).toMatch(/^\s*(source "\$ROOT\/scripts\/use-node\.sh"|export NEXT_TELEMETRY_DISABLED=1)$/m);
    }
  });
});

describe("setup.sh: progress of a download", () => {
  const source = fs.readFileSync(path.join(root, "scripts/setup.sh"), "utf8");
  const block = source.slice(source.indexOf("# WAVESMITH_PROGRESS_BEGIN"), source.indexOf("# WAVESMITH_PROGRESS_END"));
  const sh = (script: string, ...args: string[]) => spawnSync("bash", ["-uc", `${block}\n${script}`, "-", ...args], { encoding: "utf8" }).stdout.trim();
  const progress = (...numbers: number[]) => sh('download_progress "$@"', ...numbers.map(String));
  const GB = 1_000_000_000;

  it("is the share of this part, and gives no time before enough has arrived", () => {
    expect(progress(0, 0, 10 * GB, 0)).toBe("0 null");
    expect(progress(0, 5 * GB, 10 * GB, 300)).toBe("50 300");
    expect(progress(0, 9_000_000, 5 * GB, 30)).toBe("0 null");
    // Goes on after a stop with 2 of 5 GB there. The time comes from what arrived since.
    expect(progress(2 * GB, 2 * GB, 5 * GB, 0)).toBe("40 null");
    expect(progress(2 * GB, 3 * GB, 5 * GB, 100)).toBe("60 200");
    // More than expected: never 100% before it is done, and no time below zero.
    expect(progress(0, 6 * GB, 5 * GB, 100)).toBe("99 null");
    expect(progress(6 * GB, 6 * GB, 5 * GB, 5)).toBe("99 null");
  });

  it("measures only the folders of the part, so the second starts at its own beginning whatever else is there", () => {
    const checkpoints = fs.mkdtempSync(path.join(os.tmpdir(), "ws parts "));
    const put = (name: string, mb: number) => {
      fs.mkdirSync(path.dirname(path.join(checkpoints, name)), { recursive: true });
      fs.writeFileSync(path.join(checkpoints, name), Buffer.alloc(mb * 1024 * 1024, 1));
    };
    const mb = (part: string) => Math.round(Number(sh(`part_bytes "$1" "\${${part}[@]}"`, checkpoints)) / 1024 / 1024);
    try {
      expect([mb("PART_1"), mb("PART_2")]).toEqual([0, 0]);
      put("acestep-v15-turbo/model.safetensors", 3);
      put("vae/model.safetensors", 1);
      put(".cache/huggingface/x.incomplete", 2);
      // Another planning model, chosen in Settings.
      put("acestep-5Hz-lm-4B/model.safetensors", 4);
      expect([mb("PART_1"), mb("PART_2")]).toEqual([6, 0]);
      put("acestep-v15-base/.cache/huggingface/x.incomplete", 2);
      expect([mb("PART_1"), mb("PART_2")]).toEqual([6, 2]);
    } finally {
      fs.rmSync(checkpoints, { recursive: true, force: true });
    }
    // The parts are what setup.sh checks for and downloads, and their sizes are the ones the texts give.
    for (const file of WEIGHT_FILES) expect(sh('printf "%s\\n" "${PART_1[@]}"').split("\n")).toContain(file.split("/")[0]);
    expect(sh('echo "$PART_1_BYTES $PART_2_BYTES"').split(" ").map((size) => Math.round(Number(size) / GB))).toEqual([10, 5]);
  });

  it("is not complete while the installer still has steps to do", () => {
    const setup = fs.readFileSync(path.join(root, "scripts/setup.sh"), "utf8");
    const end = setup.slice(setup.lastIndexOf('write_progress "done"'));
    const says = (env: string) => bash(`${env}\nwrite_progress() { :; }\nok() { echo "$1"; }\n${end}`, os.tmpdir()).stdout.trim();
    expect(says("export WAVESMITH_INSTALLER=1")).toBe("The parts of the app are ready. The installer is not finished yet.");
    expect(says("unset WAVESMITH_INSTALLER")).toBe("Setup complete. Run: wavesmith start");
    const calls = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8").match(/^.*"\$DEST\/scripts\/setup\.sh"(?! \\).*$/gm)!;
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).toMatch(/^\s*WAVESMITH_INSTALLER=1 /);
  });

  it("the page does not stay at the last download while the tools are installed", () => {
    const afterDownloads = source.slice(source.indexOf("acestep-v15-base download failed"));
    const said = afterDownloads.indexOf('write_progress "tools"');
    expect(said).toBeGreaterThan(-1);
    expect(said).toBeLessThan(afterDownloads.indexOf("uv venv"));
  });
});

describe("setup state", () => {
  it("records a stopped setup and leaves a failed one alone", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-state-"));
    const file = path.join(dir, "setup-progress.json");
    const script = path.join(root, "scripts/mark-setup-stopped.sh");
    fs.writeFileSync(file, JSON.stringify({ running: true, phase: "setup", message: "Installing" }));
    const stopped = spawnSync("bash", [script, file], { encoding: "utf8" });
    expect(stopped.status).toBe(0);
    const body = JSON.parse(fs.readFileSync(file, "utf8")) as { running: boolean; phase: string; message: string };
    expect(body.running).toBe(false);
    expect(body.phase).toBe("stopped");
    expect(body.message).toMatch(/stopped before it finished/);

    fs.writeFileSync(file, JSON.stringify({ running: false, phase: "failed", message: "Setup stopped before it finished." }));
    expect(spawnSync("bash", [script, file], { encoding: "utf8" }).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).phase).toBe("failed");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("notes the process that writes it, so that one that was killed can be told from one under way", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-state-"));
    const file = path.join(dir, "setup-progress.json");
    const text = fs.readFileSync(path.join(root, "scripts/setup.sh"), "utf8");
    // As it is in the script, up to the end of the function.
    const writes = text.slice(text.indexOf("SETUP_PROCESS="), text.indexOf("# WAVESMITH_PROGRESS_BEGIN"));
    const ran = spawnSync("bash", ["-c", `ROOT=${JSON.stringify(root)}\nPROGRESS_FILE=${JSON.stringify(file)}\n${writes}\nwrite_progress setup null null Installing 1\necho $$\nread -r _`], { encoding: "utf8", input: "\n" });
    const note = JSON.parse(fs.readFileSync(file, "utf8")) as { running: boolean; process: { pid: number; startedAt: string } };
    expect(note).toMatchObject({ running: true, process: { pid: Number(ran.stdout), startedAt: expect.stringMatching(/\d/) } });
    // It has ended since.
    expect(setupState(JSON.stringify(note), Date.now())).toBe("no");
    expect(setupState(JSON.stringify({ ...note, process: null }), Date.now())).toBe("unsure");
    // The installer notes itself the same way before it calls that script.
    expect(fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8")).toMatch(/process: JSON\.parse\(process\.argv\[2\][^]*?cli\/process-note\.ts" "\$\$"/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("records the setup page as what it becomes, not as the script that is starting it", () => {
    const text = fs.readFileSync(path.join(root, "scripts/setup-ui.sh"), "utf8");
    const functions = ["has_dev_server", "write_pid"].map((name) => text.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, "m"))?.[0]);
    expect(functions.every(Boolean)).toBe(true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-ui-"));
    try {
      const program = `PIDFILE=${JSON.stringify(path.join(dir, "setup-ui.pid"))}
process_started() { echo then; }
process_command() { echo x >> ${JSON.stringify(path.join(dir, "asked"))}
  if [[ "$(wc -l < ${JSON.stringify(path.join(dir, "asked"))})" -lt 4 ]]; then echo "bash scripts/setup-ui.sh start"; else echo "node /x/pnpm dev --port 3000"; fi; }
${functions.join("\n")}
write_pid $$
`;
      expect(spawnSync("bash", ["-c", program], { encoding: "utf8" }).status).toBe(0);
      expect(fs.readFileSync(path.join(dir, "setup-ui.pid"), "utf8").split("\n").slice(1)).toEqual(["then", "node /x/pnpm dev --port 3000", ""]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not kill an unrelated setup-ui pid, and does not treat it as running", async () => {
    const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
    const pid = child.pid as number;
    const started = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    const command = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-ui-"));
    fs.writeFileSync(path.join(dir, "setup-ui.pid"), `${pid}\n${started}\n${command}\n`);
    const stop = spawnSync("bash", [path.join(root, "scripts/setup-ui.sh"), "stop"], {
      encoding: "utf8",
      env: { ...process.env, WAVESMITH_STATE_DIR: dir, HOME: dir },
    });
    expect(stop.status).toBe(0);
    expect(() => process.kill(pid, 0)).not.toThrow();

    fs.writeFileSync(path.join(dir, "setup-ui.pid"), `${pid}\nWed Jan 1 00:00:00 1970\npnpm dev --hostname 127.0.0.1\n`);
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    const marker = path.join(dir, "pnpm-pids");
    fs.writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh\necho $$ >> ${JSON.stringify(marker)}\nsleep 60\n`);
    fs.chmodSync(path.join(bin, "pnpm"), 0o755);
    const start = spawnSync("bash", [path.join(root, "scripts/setup-ui.sh"), "start"], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, WAVESMITH_STATE_DIR: dir, HOME: dir },
    });
    expect(start.status).toBe(0);
    expect(start.stdout).not.toMatch(/already running/);
    expect(start.stdout).toMatch(/Setup screen starting/);
    // The script returns once the server is launched, which can be before the stand-in writes its pid.
    await waitFor(() => expect(fs.readFileSync(marker, "utf8")).toMatch(/^\d+\n/));
    const launched = fs.readFileSync(marker, "utf8").trim().split("\n").filter(Boolean);
    expect(launched).toHaveLength(1);
    const again = spawnSync("bash", [path.join(root, "scripts/setup-ui.sh"), "start"], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}`, WAVESMITH_STATE_DIR: dir, HOME: dir },
    });
    expect(again.stdout).toMatch(/already running/);
    expect(fs.readFileSync(marker, "utf8").trim().split("\n").filter(Boolean)).toHaveLength(1);
    spawnSync("bash", [path.join(root, "scripts/setup-ui.sh"), "stop"], {
      encoding: "utf8",
      env: { ...process.env, WAVESMITH_STATE_DIR: dir, HOME: dir },
    });
    expect(() => process.kill(pid, 0)).not.toThrow();
    process.kill(pid, "SIGKILL");
    child.unref();
    for (const launchedPid of launched) {
      try {
        process.kill(Number(launchedPid), "SIGKILL");
      } catch {
        // The stop already ended it.
      }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps track of its setup screen when the time zone changes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-setup-zone-"));
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    const marker = path.join(dir, "pnpm-pids");
    fs.writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh\necho $$ >> ${JSON.stringify(marker)}\nsleep 60\n`, { mode: 0o755 });
    const pidFile = path.join(dir, "setup-ui.pid");
    const setupUi = (action: string, zone: string) =>
      spawnSync("bash", [path.join(root, "scripts/setup-ui.sh"), action], {
        encoding: "utf8",
        env: { ...process.env, TZ: zone, PATH: `${bin}:${process.env.PATH ?? ""}`, WAVESMITH_STATE_DIR: dir, HOME: dir },
      });
    let pid = 0;
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      expect(setupUi("start", "America/New_York").status).toBe(0);
      await waitFor(() => expect(fs.readFileSync(marker, "utf8")).toMatch(/^\d+\n/));
      const record = fs.readFileSync(pidFile, "utf8");
      pid = Number(record.split("\n")[0]);
      expect(setupUi("start", "Asia/Tokyo").stdout).toMatch(/already running/);

      // A record from an older version has local time and no zone. It is not proof, so nothing is touched.
      const local = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C", TZ: "America/New_York" },
      }).stdout.trim();
      const older = record.replace(/\n.*\n/, `\n${local}\n`);
      fs.writeFileSync(pidFile, older);
      for (const action of ["stop", "start"]) {
        const left = setupUi(action, "Asia/Tokyo");
        expect(left.status, action).toBe(1);
        expect(left.stderr, action).toMatch(/may still be running/);
        expect(fs.readFileSync(pidFile, "utf8"), action).toBe(older);
        expect(alive(), action).toBe(true);
      }

      // No time zone explains this gap, so the record is about another process.
      fs.writeFileSync(pidFile, record.replace(/\n.*\n/, "\nThu Jan  1 00:00:01 2026\n"));
      const stale = setupUi("stop", "Asia/Tokyo");
      expect(stale.status).toBe(0);
      expect(stale.stderr).toBe("");
      expect(fs.existsSync(pidFile)).toBe(false);
      expect(alive()).toBe(true);

      fs.writeFileSync(pidFile, record);
      expect(setupUi("stop", "Asia/Tokyo").status).toBe(0);
      await waitFor(() => expect(alive()).toBe(false));
      expect(fs.existsSync(pidFile)).toBe(false);
    } finally {
      if (pid) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          // The stop already ended it.
        }
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
