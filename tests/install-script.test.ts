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
import { waitFor } from "./wait";

const root = process.cwd();

function bash(script: string, home: string) {
  return spawnSync("bash", ["-s"], {
    input: script,
    encoding: "utf8",
    env: { ...process.env, HOME: home },
  });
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
    const { WAVESMITH_HOME: _unset, ...rest } = process.env;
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
  /** Only these programs exist. It is piped, as with curl, so its folder is inside the temporary home. */
  function installOnLinux(programs: Record<string, string>, extra: (home: string) => Record<string, string> = () => ({})) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ws linux "));
    const bin = path.join(home, "bin");
    fs.mkdirSync(bin);
    for (const name of ["awk", "basename", "cat", "dirname", "grep", "gzip", "head", "ln", "mkdir", "mktemp", "mv", "readlink", "rm", "sed", "tail", "tar"]) {
      const real = ["/bin", "/usr/bin"].map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file));
      if (real) fs.symlinkSync(real, path.join(bin, name));
    }
    for (const [name, body] of Object.entries({ uname: 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi', ...programs })) {
      fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    const run = spawnSync("/bin/bash", ["-s", "--", "--demo"], {
      input: fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8"),
      encoding: "utf8",
      env: { HOME: home, PATH: bin, ...extra(home) } as unknown as NodeJS.ProcessEnv,
    });
    const left = fs.readdirSync(home, { recursive: true, encoding: "utf8" }).filter((name) => name !== "bin" && !name.startsWith("bin/"));
    fs.rmSync(home, { recursive: true, force: true });
    return { status: run.status, text: run.stdout + run.stderr, left };
  }

  it("names the exact line when it may not install packages, and changes nothing", () => {
    const refused = installOnLinux({ "apt-get": "echo ran; exit 1", sudo: "exit 1" });
    expect(refused.status).toBe(1);
    expect(refused.text).toContain("\n     sudo apt-get update && sudo apt-get install -y curl ca-certificates git\n");
    expect(refused.text).not.toContain("ran");
    expect(refused.left).toEqual([]);
    const other = installOnLinux({});
    expect(other.status).toBe(1);
    expect(other.text).toContain("Install them with your system's package manager");
    expect(other.left).toEqual([]);
  });

  it("refuses a kept folder inside the folders of its own, and a copy in them, before it changes anything", () => {
    const own = [".local/share/wavesmith", ".local/share/wavesmith/data", ".local/state/wavesmith/x"];
    for (const [key, place] of [...own.map((dir) => ["DATA_DIR", dir]), ["ENGINE_DIR", own[1]], ["WAVESMITH_HOME", own[1]]] as [string, string][]) {
      const refused = installOnLinux({ curl: "echo ran", git: "echo ran" }, (home) => ({ [key]: path.join(home, place) }));
      expect(refused.status, `${key} ${place}`).toBe(1);
      expect(refused.text, `${key} ${place}`).toContain("That folder is for the tools and the log of Wavesmith, and uninstall removes it.");
      expect(refused.text).not.toContain("ran");
      expect(refused.left).toEqual([]);
    }
  });

  it("does not use a download whose checksum is wrong, and leaves none of it", () => {
    const curl = `for last; do :; done
while [ "$1" != -o ]; do shift; done
case "$last" in
  */SHASUMS256.txt) echo "${"0".repeat(64)}  node-v22.24.0-linux-x64.tar.gz" >"$2" ;;
  *) echo not-node >"$2" ;;
esac`;
    const bad = installOnLinux({ curl, git: "exit 0", sha256sum: `echo "${"1".repeat(64)}  -"` });
    expect(bad.status).toBe(1);
    expect(bad.text).toContain("A download was damaged or changed on the way (node-v22.24.0-linux-x64.tar.gz), so it was not used.");
    expect(bad.left.filter((name) => /node|download/.test(name))).toEqual([]);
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
  const progress = (...numbers: number[]) =>
    spawnSync("bash", ["-uc", `${block}\ndownload_progress "$@"`, "-", ...numbers.map(String)], { encoding: "utf8" }).stdout.trim();
  const GB = 1_000_000_000;

  it("counts only this download, and gives no time before enough has arrived", () => {
    expect(progress(0, 0, 10 * GB, 0)).toBe("0 null");
    expect(progress(0, 5 * GB, 10 * GB, 300)).toBe("50 300");
    // The second model, with 10 GB of the first beside it. It said 67% and "2 hours 34 minutes" here.
    expect(progress(10 * GB, 10 * GB + 9_000_000, 15 * GB, 30)).toBe("0 null");
    expect(progress(10 * GB, 12 * GB, 15 * GB, 100)).toBe("40 150");
    expect(progress(10 * GB, 16 * GB, 15 * GB, 100)).toBe("99 null");
    // Bigger at the start than expected at the end: no division by zero.
    expect(progress(16 * GB, 16 * GB, 15 * GB, 5)).toBe("0 null");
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
