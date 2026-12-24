/**
 * wavesmith's command decisions: arguments, the pid lock, ports, and doctor.
 * The machine is a fake. Nothing here binds a port or shells out.
 */
import { describe, expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../cli/args.ts";
import { doctorChecks, doctorFailed, nodeMajor } from "../cli/doctor.ts";
import { childEnv, loadEnvFile } from "../cli/envfile.ts";
import { parseBtime, parseKernProcStart, parseLsofExecutable, parseProcStatStart, readProcessIdentity, isOurProcess, isUnprovenLocalStart, SUPERVISOR_MARKER, type ProcessIdentity } from "../cli/identity.ts";
import {
  checkoutBlocksUninstall,
  classifyDelete,
  commitDelete,
  hasWavesmithMarker,
  isDeniedSystemPath,
  SYSTEM_DIR_NAMES,
  type DeleteIO,
} from "../cli/uninstall-guard.ts";
import type { CliIo } from "../cli/io.ts";
import { renderLaunchAgent } from "../cli/launchd.ts";
import { releaseLock, takeStartLock, tryAcquireLock } from "../cli/lock.ts";
import { decideStart, parsePid, portFrom, serializePid } from "../cli/pid.ts";
import { lastLines, planUninstall, resolveConfiguredDir, stripWavesmithPath, updateCommands } from "../cli/plans.ts";
import { addressesOnPort, assessPort, parseLsof, parseProcNet, parseSs } from "../cli/ports.ts";
import { realIo } from "../cli/real-io.ts";
import { run } from "../cli/run.ts";

function installerProgress(): string {
  return JSON.stringify({
    running: false,
    phase: "done",
    percent: 100,
    etaSeconds: null,
    message: "Setup finished",
    updatedAt: "2026-11-11T00:00:00.000Z",
  });
}

/** macOS temp paths sit behind the /var symlink. The plan and the guard report real paths. */
function realTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** Run with TZ set, as a shell in another time zone would. */
function inZone<T>(zone: string, task: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  const restore = () => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  };
  let result: T;
  try {
    result = task();
  } catch (err) {
    restore();
    throw err;
  }
  if (result instanceof Promise) void result.finally(restore).catch(() => {});
  else restore();
  return result;
}

/** A real Node process whose script path ends the way a Wavesmith process does. It waits to be stopped. */
async function spawnStandIn(script: string, args: string[]) {
  const dir = realTempDir("wavesmith-standin-");
  const file = path.join(dir, script);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'process.stdout.write("up\\n");\nsetInterval(() => {}, 1000);\n');
  const child = spawn(process.execPath, [file, ...args], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await Promise.race([new Promise((resolve) => child.stdout.once("data", resolve)), exited]);
  return {
    pid: child.pid as number,
    exited,
    cleanup() {
      child.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const commands = ["start", "stop", "status", "open", "update", "doctor", "logs", "uninstall", "login"] as const;

function fakeIo(overrides: Partial<CliIo> = {}): CliIo & {
  out: string;
  err: string;
  removed: string[];
  written: Record<string, string>;
  spawned: number;
  supervised: number;
  execs: string[][];
} {
  const files: Record<string, string> = {};
  const alive = new Set<number>();
  const io = {
    out: "",
    err: "",
    removed: [] as string[],
    written: files,
    spawned: 0,
    supervised: 0,
    execs: [] as string[][],
    stdout(text: string) {
      io.out += text;
    },
    stderr(text: string) {
      io.err += text;
    },
    env: { PORT: "3000" } as Record<string, string | undefined>,
    platform: "darwin",
    home: "/Users/ada",
    root: "/Users/ada/Wavesmith",
    stateDir: "/Users/ada/Library/Application Support/Wavesmith",
    uid: 501,
    readText(file: string) {
      return files[file] ?? null;
    },
    writeText(file: string, data: string) {
      files[file] = data;
    },
    remove(file: string) {
      io.removed.push(file);
      delete files[file];
    },
    exists(file: string) {
      return file in files || file.endsWith("/.venv") || file.endsWith("BUILD_ID");
    },
    pidAlive(pid: number) {
      return alive.has(pid);
    },
    processIdentity() {
      return null;
    },
    acquireStartLock() {
      return true;
    },
    releaseStartLock() {},
    async waitUntilListening() {
      return true;
    },
    listenAddresses() {
      return [] as string[];
    },
    diskFreeBytes() {
      return 40 * 1024 * 1024 * 1024;
    },
    command(name: string) {
      if (name === "node") return { ok: true, version: "v22.14.0" };
      return { ok: true, version: `${name} 1` };
    },
    async engineHealthy() {
      return true;
    },
    weightsPresent() {
      return true;
    },
    hostedEngine() {
      return null;
    },
    buildPresent() {
      return true;
    },
    exec(command: string, args: string[]) {
      io.execs.push([command, ...args]);
      return { code: 0 };
    },
    spawnSupervisor() {
      io.spawned += 1;
      alive.add(4242);
      return 4242;
    },
    async supervise() {
      io.supervised += 1;
      return 0;
    },
    signal(pid: number) {
      alive.delete(pid);
    },
    openUrl() {},
    isTty() {
      return false;
    },
    prompt() {
      return "n";
    },
    sleep() {},
    logText() {
      return "engine ready\napp ready\n";
    },
    followLogs() {},
    ...overrides,
  };
  return io;
}

describe("start without a music engine", () => {
  it("opens the app, where a hosted engine can be chosen, and says what is missing", async () => {
    const io = fakeIo({ exists: () => false });
    expect(await run(["start"], io)).toBe(0);
    expect(io.spawned).toBe(1);
    expect(io.err).toContain("choose a hosted music engine in Settings");
  });
});

describe("parseArgs", () => {
  it("lists every command", () => {
    for (const command of commands) {
      const parsed = parseArgs([command]);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.command).toBe(command);
    }
  });

  it("rejects an unknown command and an unknown flag", () => {
    const unknown = parseArgs(["explode"]);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.message).toMatch(/Unknown command/);
    const flag = parseArgs(["start", "--lan"]);
    expect(flag.ok).toBe(false);
  });

  it("reads start and uninstall flags", () => {
    const start = parseArgs(["start", "--no-open", "--foreground"]);
    expect(start.ok).toBe(true);
    if (start.ok) {
      expect(start.flags.noOpen).toBe(true);
      expect(start.flags.foreground).toBe(true);
    }
    const logs = parseArgs(["logs", "-f"]);
    expect(logs.ok).toBe(true);
    if (logs.ok) expect(logs.flags.follow).toBe(true);
    const remove = parseArgs(["uninstall", "--delete-data", "--delete-weights"]);
    expect(remove.ok).toBe(true);
    if (remove.ok) {
      expect(remove.flags.deleteData).toBe(true);
      expect(remove.flags.deleteWeights).toBe(true);
    }
  });

  it("prints usage when the command is missing", () => {
    const parsed = parseArgs([]);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.exitCode).toBe(1);
      expect(parsed.message).toMatch(/wavesmith start/);
    }
  });
});

describe("pid and ports", () => {
  it("round-trips a pid file and ignores garbage", () => {
    const raw = serializePid({
      supervisorPid: 10,
      enginePid: 11,
      appPid: null,
      port: 3000,
      startedAt: "t",
      engineStartedAt: "e",
      appStartedAt: null,
    });
    expect(parsePid(raw)?.supervisorPid).toBe(10);
    expect(parsePid(raw)?.engineStartedAt).toBe("e");
    expect(parsePid('{"supervisorPid":1,"port":3000,"startedAt":"t"}')?.appStartedAt).toBeNull();
    expect(parsePid("nope")).toBeNull();
    expect(parsePid(null)).toBeNull();
  });

  it("does not start a second copy, and refuses a port open on every network", () => {
    expect(
      decideStart({
        record: {
          supervisorPid: 5,
          enginePid: null,
          appPid: null,
          port: 3000,
          startedAt: "",
          engineStartedAt: null,
          appStartedAt: null,
        },
        supervisorAlive: true,
        listeners: ["127.0.0.1"],
        port: 3000,
      }).action,
    ).toBe("already");
    const refused = decideStart({
      record: null,
      supervisorAlive: false,
      listeners: ["0.0.0.0"],
      port: 3000,
    });
    expect(refused.action).toBe("refuse");
    if (refused.action === "refuse") expect(refused.fix).toMatch(/127\.0\.0\.1/);
    expect(
      decideStart({ record: null, supervisorAlive: false, listeners: [], port: 3000 }).action,
    ).toBe("start");
  });

  it("reads loopback and wildcard listeners", () => {
    expect(assessPort(3000, ["127.0.0.1"]).ok).toBe(true);
    expect(assessPort(8001, []).ok).toBe(true);
    expect(assessPort(3000, ["*"]).ok).toBe(false);
    expect(assessPort(3000, ["::"]).fix).toMatch(/127\.0\.0\.1/);
    const proc = parseProcNet(" 0: 0100007F:0BB8 00000000:0000 0A 0 0 0 0\n", "v4");
    expect(addressesOnPort(proc, 3000)).toEqual(["127.0.0.1"]);
    const any = parseProcNet(" 0: 00000000:0BB8 00000000:0000 0A 0 0 0 0\n", "v4");
    expect(addressesOnPort(any, 3000)).toEqual(["0.0.0.0"]);
    expect(parseSs("LISTEN 0 511 127.0.0.1:3000 0.0.0.0:*\n").map((row) => row.address)).toEqual([
      "127.0.0.1",
    ]);
    expect(parseLsof("node 1 user 23u IPv4 TCP *:3000 (LISTEN)\n")[0]?.address).toBe("*");
    expect(portFrom({})).toBe(3000);
    expect(portFrom({ PORT: "3100" })).toBe(3100);
    expect(portFrom({ PORT: "nope" })).toBe(3000);
  });
});

describe("doctor", () => {
  const okCommand = { ok: true, version: "v22.14.0" };
  const base = {
    commands: {
      brew: { ok: true, version: "Homebrew 4" },
      node: okCommand,
      pnpm: { ok: true, version: "pnpm 10" },
      uv: { ok: true, version: "uv 0.11.21" },
      ffmpeg: { ok: true, version: "ffmpeg 7" },
      python312: { ok: true, version: "Python 3.12.0" },
      git: { ok: true, version: "git 2" },
    },
    diskFreeBytes: 40 * 1024 * 1024 * 1024,
    weightsPresent: true,
    port3000: ["127.0.0.1"] as string[],
    port8001: [] as string[],
    engineHealthy: false,
  };

  it("accepts Node 22 and Node 26", () => {
    expect(nodeMajor("v22.14.0")).toBe(22);
    expect(nodeMajor("v26.3.0")).toBe(26);
    expect(doctorFailed(doctorChecks(base))).toBe(false);
  });

  it("gives a fix for every failure", () => {
    const checks = doctorChecks({
      ...base,
      commands: {
        ...base.commands,
        brew: { ok: false, version: "" },
        node: { ok: true, version: "v18.20.0" },
        ffmpeg: { ok: false, version: "" },
      },
      diskFreeBytes: 1024,
      weightsPresent: false,
      port3000: ["0.0.0.0"],
      port8001: ["127.0.0.1"],
      engineHealthy: false,
    });
    const failed = checks.filter((check) => !check.ok);
    expect(failed.length).toBeGreaterThan(0);
    for (const check of failed) {
      expect(check.fix && check.fix.length > 0).toBe(true);
    }
    expect(failed.map((check) => check.name)).toEqual(
      expect.arrayContaining(["Homebrew", "Node.js", "ffmpeg", "Disk space", "Model weights", "App port 3000", "Engine health"]),
    );
  });
});

describe("run", () => {
  it("does not spawn when a supervisor is already alive", async () => {
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 7,
      enginePid: null,
      appPid: null,
      port: 3000,
      startedAt: "sup",
      engineStartedAt: null,
      appStartedAt: null,
    });
    io.processIdentity = (pid) =>
      pid === 7 ? { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" } : null;
    const code = await run(["start"], io);
    expect(code).toBe(0);
    expect(io.spawned).toBe(0);
    expect(io.out).toMatch(/already running/);
    expect(io.out).toMatch(/127\.0\.0\.1:3000/);
  });

  it("starts one supervisor when the port is free", async () => {
    const io = fakeIo();
    const code = await run(["start", "--no-open"], io);
    expect(code).toBe(0);
    expect(io.spawned).toBe(1);
    expect(io.out).toMatch(/127\.0\.0\.1:3000/);
  });

  it("refuses to bind when port 3000 is open on every network", async () => {
    const io = fakeIo({
      listenAddresses: () => ["0.0.0.0"],
    });
    const code = await run(["start"], io);
    expect(code).toBe(1);
    expect(io.spawned).toBe(0);
    expect(io.err).toMatch(/127\.0\.0\.1/);
  });

  it("stops the recorded processes", async () => {
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 9,
      enginePid: 10,
      appPid: 11,
      port: 3000,
      startedAt: "sup",
      engineStartedAt: "eng",
      appStartedAt: "app",
    });
    io.processIdentity = (pid) => {
      if (pid === 9) return { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" };
      if (pid === 10) return { command: "uv run acestep-api --host 127.0.0.1", startedAt: "eng", executable: "/usr/bin/uv" };
      if (pid === 11) return { command: "pnpm exec next start --hostname 127.0.0.1", startedAt: "app", executable: "/usr/bin/pnpm" };
      return null;
    };
    const living = new Set([9, 10, 11]);
    io.pidAlive = (pid) => living.has(pid);
    io.signal = (pid) => living.delete(pid);
    expect(await run(["stop"], io)).toBe(0);
    expect(io.out).toMatch(/stopped/);
    expect(living.size).toBe(0);
  });

  it("updates without deleting songs or .env", async () => {
    const io = fakeIo();
    expect(await run(["update"], io)).toBe(0);
    expect(io.execs).toEqual(updateCommands());
    expect(io.spawned).toBe(0);
    expect(io.removed.some((file) => file.endsWith("/data") || file.endsWith("/.env"))).toBe(false);
    expect(JSON.stringify(io.execs)).not.toMatch(/data\/|\.env/);
  });

  it("keeps songs and models when uninstall is not a conversation", async () => {
    const io = fakeIo();
    expect(await run(["uninstall"], io)).toBe(0);
    expect(io.removed).not.toContain("/Users/ada/Wavesmith/data");
    expect(io.removed).not.toContain("/Users/ada/Wavesmith/engine");
    expect(io.removed).not.toContain("/Users/ada/Wavesmith");
    expect(io.removed).toContain(io.stateDir);
    expect(io.execs[0]).toEqual([
      "launchctl",
      "bootout",
      "gui/501",
      "/Users/ada/Library/LaunchAgents/com.wavesmith.login.plist",
    ]);
    expect(io.out).toMatch(/data/);
    expect(io.out).toMatch(/folder stays/);
    const plan = planUninstall({
      root: "/Users/ada/Wavesmith",
      home: "/Users/ada",
      stateDir: "/Users/ada/Library/Application Support/Wavesmith",
      deleteData: false,
      deleteWeights: false,
      dataDir: "/Users/ada/Wavesmith/data",
      engineDir: "/Users/ada/Wavesmith/engine/ACE-Step-1.5",
    });
    expect(plan.keep).toEqual(
      expect.arrayContaining([
        "/Users/ada/Wavesmith/data",
        "/Users/ada/Wavesmith/.env",
        "/Users/ada/Wavesmith/engine/ACE-Step-1.5",
      ]),
    );
    expect(plan.remove).not.toContain("/Users/ada/Wavesmith");
  });

  it("writes a login item with no secrets", async () => {
    const io = fakeIo();
    expect(await run(["login", "on"], io)).toBe(0);
    const plist = io.written["/Users/ada/Library/LaunchAgents/com.wavesmith.login.plist"] ?? "";
    expect(plist).toMatch(/wavesmith-login\.sh/);
    expect(plist).not.toMatch(/XAI_API_KEY|EnvironmentVariables|BEGIN/);
    expect(renderLaunchAgent("/tmp/wavesmith-login.sh")).not.toMatch(/secret-token/);
    expect(io.out).toMatch(/starts now, and again each time you log in/);
  });

  it("doctor prints fixes from the fake machine", async () => {
    const io = fakeIo({
      command: (name) => (name === "brew" ? { ok: false, version: "" } : { ok: true, version: "v22.0.0" }),
      weightsPresent: () => false,
    });
    expect(await run(["doctor"], io)).toBe(1);
    expect(io.out).toMatch(/Fix: /);
  });
});

describe("env file", () => {
  it("keeps values for child processes and forces loopback", () => {
    const parsed = loadEnvFile("# comment\nXAI_API_KEY=secret-token\nPORT=3000\n");
    expect(parsed.XAI_API_KEY).toBe("secret-token");
    const env = childEnv("HOSTNAME=0.0.0.0\nMOCK_ENGINE=0\nPORT=3000\n", {
      PATH: "/usr/bin",
      MOCK_ENGINE: "1",
    });
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.MOCK_ENGINE).toBe("1");
    expect(env.PORT).toBe("3000");
    expect(lastLines("a\nb\nc\n", 2)).toBe("b\nc");
  });
});

describe("process identity", () => {
  it("reads a start tick after the comm field", () => {
    const fields = ["S", "1", "1", "1", "0", "-1", "0", "0", "0", "0", "0", "0", "0", "0", "20", "0", "1", "0", "0", "424242"];
    expect(parseProcStatStart(`42 (cli/main.ts) ${fields.join(" ")}`)).toBe("424242");
    expect(parseProcStatStart(`7 (next (server)) ${fields.join(" ").replace("424242", "99")}`)).toBe("99");
    expect(parseBtime("cpu 1\nbtime 1700000000\n")).toBe("1700000000");
    expect(parseKernProcStart("p_starttime = { tv_sec = 1700000000 tv_usec = 42 }")).toBe("1700000000.000042");
    const self = readProcessIdentity(process.pid);
    if (fs.existsSync("/proc/self/stat")) {
      const ticks = parseProcStatStart(fs.readFileSync("/proc/self/stat", "utf8"));
      expect(ticks).toMatch(/^\d+$/);
      expect(self?.startedAt.endsWith(`:${ticks}`)).toBe(true);
    } else {
      // The recorded start is whole seconds, or seconds.microseconds where sysctl reports it.
      const started = self?.startedAt ?? "";
      const at = /^\d+\.\d{6}$/.test(started) ? Number(started) * 1000 : Date.parse(started);
      expect(Math.abs(at - performance.timeOrigin)).toBeLessThan(5_000);
    }
    expect(readProcessIdentity(process.pid)?.startedAt).toBe(self?.startedAt);
    expect(fs.realpathSync(self?.executable ?? "")).toBe(fs.realpathSync(process.execPath));
  });

  it("reads the program from lsof, not a library it loaded", () => {
    const listing = "p10\nftxt\nn/opt/homebrew/Cellar/node/26/bin/node\nftxt\nn/opt/lib/libuv.dylib\nftxt\nn/usr/lib/dyld\n";
    expect(parseLsofExecutable(listing)).toBe("/opt/homebrew/Cellar/node/26/bin/node");
    expect(parseLsofExecutable("p10\n")).toBe("");
  });

  it("reads the same start time in every time zone", () => {
    const read = (zone: string) => inZone(zone, () => readProcessIdentity(process.pid));
    const tokyo = read("Asia/Tokyo");
    const newYork = read("America/New_York");
    expect(tokyo?.startedAt).toBeTruthy();
    expect(newYork?.startedAt).toBe(tokyo?.startedAt);
    // The zone really was different for the two reads.
    if (process.platform === "darwin") expect(newYork?.localStartedAt).not.toBe(tokyo?.localStartedAt);
  });

  it("stops a real app process when the supervisor is already dead", async () => {
    const app = await spawnStandIn("next", ["start", "--hostname", "127.0.0.1"]);
    const gone = spawnSync(process.execPath, ["-e", ""]);
    try {
      const io = fakeIo();
      io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
        supervisorPid: gone.pid,
        enginePid: null,
        appPid: app.pid,
        port: 3000,
        startedAt: "gone",
        engineStartedAt: null,
        appStartedAt: readProcessIdentity(app.pid)?.startedAt ?? "",
      });
      io.processIdentity = (asked) => readProcessIdentity(asked);
      const signaled: number[] = [];
      io.signal = (target, signal) => {
        signaled.push(target);
        process.kill(target, signal);
      };
      expect(await inZone("Asia/Tokyo", () => run(["stop"], io))).toBe(0);
      expect(signaled).toEqual([app.pid]);
      expect(io.out).toMatch(/Wavesmith stopped/);
      await app.exited;
    } finally {
      app.cleanup();
    }
  });

  describe("a pid file written before start times named their zone", () => {
    const local = "Wed Dec 23 22:36:13 2026";
    const program = { command: "node /w/cli/main.ts __supervise", executable: "/usr/bin/node" };
    const older = (identity: ProcessIdentity) => {
      const io = fakeIo();
      io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
        supervisorPid: 9,
        enginePid: null,
        appPid: null,
        port: 3000,
        startedAt: local,
        engineStartedAt: null,
        appStartedAt: null,
      });
      let living = true;
      io.processIdentity = (pid) => (pid === 9 && living ? identity : null);
      io.pidAlive = () => living;
      const signaled: number[] = [];
      io.signal = (pid) => {
        signaled.push(pid);
        living = false;
      };
      return { io, signaled };
    };

    it("still stops the copy while the zone is unchanged", async () => {
      const { io, signaled } = older({ ...program, startedAt: "Thu Dec 24 03:36:13 2026 UTC", localStartedAt: local });
      expect(await run(["stop"], io)).toBe(0);
      expect(signaled).toEqual([9]);
    });

    it("touches nothing and says so while the gap is a possible zone offset", async () => {
      const moved = { ...program, startedAt: "Thu Dec 24 03:36:13 2026 UTC", localStartedAt: "Thu Dec 24 12:36:13 2026" };
      for (const command of ["status", "stop", "start", "open", "update", "uninstall"]) {
        const { io, signaled } = older(moved);
        expect(await run([command], io), command).toBe(command === "status" ? 0 : 1);
        expect(io.out + io.err, command).toMatch(/may still be running/);
        expect(io.out + io.err, command).toMatch(/process 9 /);
        expect(io.out + io.err, command).toMatch(/Fix: change the time zone back.*wavesmith stop\nIf you can't, restart/);
        expect(signaled, command).toEqual([]);
        expect(io.removed, command).toEqual([]);
        expect(io.execs, command).toEqual([]);
        expect(io.spawned, command).toBe(0);
      }
    });

    it("clears the file and signals nothing when the gap is an impossible zone offset", async () => {
      const starts = [
        "Thu Dec 31 03:36:13 2026 UTC", // A week later, on the same second.
        "Thu Dec 24 03:36:14 2026 UTC", // One second away from New York.
        "Thu Dec 24 10:51:13 2026 UTC", // Behind UTC by 12:15.
        "Wed Dec 23 08:21:13 2026 UTC", // Ahead of UTC by 14:15.
        "1798688173.000042", // The week-later start, as sysctl reports it.
      ];
      for (const startedAt of starts) {
        for (const command of ["stop", "start"]) {
          const { io, signaled } = older({ ...program, startedAt, localStartedAt: "Wed Dec 30 22:36:13 2026" });
          expect(await run([command, ...(command === "start" ? ["--no-open"] : [])], io), startedAt).toBe(0);
          expect(io.out + io.err, startedAt).not.toMatch(/may still be running/);
          expect(io.removed, startedAt).toContain(`${io.stateDir}/wavesmith.pid`);
          expect(signaled, startedAt).toEqual([]);
        }
      }
    });

    it("refuses at both ends of the possible zone offset range, and for a padded day", () => {
      const unproven = (expectedStartedAt: string, startedAt: string) =>
        isUnprovenLocalStart({ expectedStartedAt, marker: SUPERVISOR_MARKER, actual: { ...program, startedAt } });
      expect(unproven(local, "Thu Dec 24 10:36:13 2026 UTC")).toBe(true);
      expect(unproven(local, "Wed Dec 23 08:36:13 2026 UTC")).toBe(true);
      expect(unproven(local, "Wed Dec 23 16:51:13 2026 UTC")).toBe(true);
      expect(unproven("Thu Dec  3 09:00:00 2026", "Thu Dec  3 14:00:00 2026 UTC")).toBe(true);
      expect(unproven("Thu Dec  3 09:00:00 2026", "Thu Dec  3 14:00:01 2026 UTC")).toBe(false);
    });

    it("clears the file when the pid now belongs to another program", async () => {
      const { io, signaled } = older({ command: "sleep 60", executable: "/bin/sleep", startedAt: "Thu Dec 24 09:00:00 2026 UTC" });
      expect(await run(["stop"], io)).toBe(0);
      expect(io.out).toMatch(/not running/);
      expect(io.removed).toContain(`${io.stateDir}/wavesmith.pid`);
      expect(signaled).toEqual([]);
    });
  });

  it("recognizes and stops a real supervisor process", async () => {
    const supervisor = await spawnStandIn("cli/main.ts", ["__supervise"]);
    const pid = supervisor.pid;
    try {
      const io = fakeIo();
      io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
        supervisorPid: pid,
        enginePid: null,
        appPid: null,
        port: 3000,
        startedAt: readProcessIdentity(pid)?.startedAt ?? "",
        engineStartedAt: null,
        appStartedAt: null,
      });
      io.processIdentity = (asked) => readProcessIdentity(asked);
      expect(await run(["status"], io)).toBe(0);
      expect(io.out).toMatch(/Wavesmith is running/);
      const signaled: number[] = [];
      io.signal = (target, signal) => {
        signaled.push(target);
        process.kill(target, signal);
      };
      expect(await run(["stop"], io)).toBe(0);
      expect(signaled).toEqual([pid]);
      expect(io.out).toMatch(/Wavesmith stopped/);
      await supervisor.exited;
    } finally {
      supervisor.cleanup();
    }
  });

  it("does not treat a renamed argv string as Wavesmith", () => {
    const spoof = "node --experimental-strip-types cli/main.ts __supervise";
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: SUPERVISOR_MARKER,
        actual: { command: `${spoof}\0`, startedAt: "100:200", executable: "/usr/bin/node" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: SUPERVISOR_MARKER,
        actual: { command: `${spoof}\0`, startedAt: "100:200", executable: "/usr/bin/sleep" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: "next",
        actual: { command: "next start --hostname 127.0.0.1", startedAt: "100:200", executable: "/bin/sleep" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: SUPERVISOR_MARKER,
        actual: {
          command: "/usr/bin/node\0--experimental-strip-types\0/workspace/cli/main.ts\0__supervise",
          startedAt: "100:200",
          executable: "/usr/bin/node",
        },
      }),
    ).toBe(true);
  });

  it("does not kill a process that only borrowed the supervisor name", async () => {
    const child = spawn("bash", ["-c", "exec -a 'node --experimental-strip-types cli/main.ts __supervise' sleep 60"], {
      detached: true,
      stdio: "ignore",
    });
    // bash replaces itself with sleep a moment after it starts.
    const identity = await vi.waitFor(
      () => {
        const found = readProcessIdentity(child.pid as number);
        expect(found?.executable).toMatch(/\/(sleep|coreutils|busybox)$/);
        return found;
      },
      { timeout: 3_000, interval: 50 },
    );
    expect(identity?.command).toContain(SUPERVISOR_MARKER);
    expect(
      isOurProcess({
        expectedStartedAt: identity?.startedAt ?? "",
        marker: SUPERVISOR_MARKER,
        actual: identity,
      }),
    ).toBe(false);
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: child.pid as number,
      enginePid: null,
      appPid: null,
      port: 3000,
      startedAt: identity?.startedAt ?? "",
      engineStartedAt: null,
      appStartedAt: null,
    });
    io.processIdentity = (asked) => (asked === child.pid ? readProcessIdentity(asked) : null);
    const signaled: number[] = [];
    io.signal = (pid) => signaled.push(pid);
    expect(await run(["stop"], io)).toBe(0);
    expect(signaled).toEqual([]);
    try {
      process.kill(child.pid as number, "SIGKILL");
    } catch {
      // Already gone.
    }
    child.unref();
  });

  it("rejects a mismatched command or start time", () => {
    const actual = { command: "sleep 300", startedAt: "100:200" };
    expect(isOurProcess({ expectedStartedAt: "100:200", marker: "cli/main.ts", actual })).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:1",
        marker: "cli/main.ts",
        actual: { command: "node cli/main.ts __supervise", startedAt: "100:200" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: "cli/main.ts",
        actual: { command: "node cli/main.ts __supervise", startedAt: "100:200", executable: "" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: "cli/main.ts",
        actual: { command: "node cli/main.ts __supervise", startedAt: "100:200" },
      }),
    ).toBe(false);
    expect(
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: "cli/main.ts",
        actual: { command: "node cli/main.ts __supervise", startedAt: "100:200", executable: "/usr/bin/node" },
      }),
    ).toBe(true);
    expect(isOurProcess({ expectedStartedAt: "", marker: "cli/main.ts", actual })).toBe(false);
    expect(isOurProcess({ expectedStartedAt: "100:200", marker: "cli/main.ts", actual: null })).toBe(false);
  });

  it("does not kill a live unrelated process, and does not call it Wavesmith", async () => {
    const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
    const pid = child.pid;
    expect(pid).toBeTruthy();
    const identity = readProcessIdentity(pid as number);
    expect(identity?.command).toMatch(/sleep/);
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: pid as number,
      enginePid: pid as number,
      appPid: null,
      port: 3000,
      startedAt: identity?.startedAt ?? "missing",
      engineStartedAt: identity?.startedAt ?? "missing",
      appStartedAt: null,
    });
    io.processIdentity = (asked) => (asked === pid ? readProcessIdentity(asked) : null);
    io.pidAlive = () => true;
    const signaled: number[] = [];
    io.signal = (target) => signaled.push(target);
    expect(await run(["stop"], io)).toBe(0);
    expect(signaled).toEqual([]);
    expect(io.out).toMatch(/not running/);
    expect(() => process.kill(pid as number, 0)).not.toThrow();

    const start = fakeIo();
    start.written[`${start.stateDir}/wavesmith.pid`] = io.written[`${io.stateDir}/wavesmith.pid`] ?? "";
    start.processIdentity = io.processIdentity;
    start.pidAlive = () => true;
    expect(await run(["start", "--no-open"], start)).toBe(0);
    expect(start.out).not.toMatch(/already running/);
    expect(start.spawned).toBe(1);
    process.kill(pid as number, "SIGKILL");
    child.unref();
  });

  it("does not signal when the start time changed under the same command", async () => {
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 9,
      enginePid: null,
      appPid: null,
      port: 3000,
      startedAt: "100:1",
      engineStartedAt: null,
      appStartedAt: null,
    });
    io.processIdentity = () => ({ command: "node cli/main.ts __supervise", startedAt: "100:999" });
    io.pidAlive = () => true;
    const signaled: number[] = [];
    io.signal = (pid) => signaled.push(pid);
    expect(await run(["stop"], io)).toBe(0);
    expect(signaled).toEqual([]);
  });

  it("does not SIGKILL a pid that was reused after SIGTERM", async () => {
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 9,
      enginePid: null,
      appPid: null,
      port: 3000,
      startedAt: "sup",
      engineStartedAt: null,
      appStartedAt: null,
    });
    let checks = 0;
    io.processIdentity = () => {
      checks += 1;
      if (checks > 1) return { command: "sleep 60", startedAt: "other" };
      return { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" };
    };
    io.pidAlive = () => true;
    const signals: string[] = [];
    io.signal = (_pid, signal) => signals.push(signal);
    expect(await run(["stop"], io)).toBe(0);
    expect(signals).toEqual(["SIGTERM"]);
  });
});

describe("start lock and update", () => {
  it("lets only one mkdir lock win", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-lock-"));
    const lock = path.join(dir, "start.lock");
    expect(tryAcquireLock(lock)).toBe(true);
    expect(tryAcquireLock(lock)).toBe(false);
    releaseLock(lock);
    expect(tryAcquireLock(lock)).toBe(true);
    releaseLock(lock);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("two processes cannot both take the start lock", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-lock-race-"));
    const lock = path.join(dir, "start.lock");
    const script = `
      import { tryAcquireLock } from ${JSON.stringify(path.join(process.cwd(), "cli/lock.ts"))};
      process.stdout.write(tryAcquireLock(process.argv[1]) ? "yes" : "no");
    `;
    const runOne = () =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script, lock], {
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk: Buffer) => {
          err += chunk.toString("utf8");
        });
        child.on("error", reject);
        child.on("close", (code) => {
          if (code !== 0) reject(new Error(err || `lock racer exited ${code}`));
          else resolve(out);
        });
      });
    const [first, second] = await Promise.all([runOne(), runOne()]);
    expect([first, second].sort()).toEqual(["no", "yes"]);
    releaseLock(lock);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("a second start does not spawn while the lock is held", async () => {
    const io = fakeIo();
    io.acquireStartLock = () => false;
    expect(await run(["start"], io)).toBe(1);
    expect(io.spawned).toBe(0);
    expect(io.err).toMatch(/already starting/);
  });

  it("steals a lock whose owner is not Wavesmith", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-stale-lock-"));
    const lock = path.join(dir, "start.lock");
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, "owner"), JSON.stringify({ pid: 4242, startedAt: "old" }));
    const took = takeStartLock({
      dir: lock,
      ownerPid: process.pid,
      ownerStartedAt: "now",
      identity: () => ({ command: "sleep 60", startedAt: "old" }),
    });
    expect(took).toBe(true);
    releaseLock(lock);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("stops a running app before update and starts it again", async () => {
    const io = fakeIo();
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 9,
      enginePid: 10,
      appPid: 11,
      port: 3000,
      startedAt: "sup",
      engineStartedAt: "eng",
      appStartedAt: "app",
    });
    io.processIdentity = (pid) => {
      if (pid === 9) return { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" };
      if (pid === 10) return { command: "acestep-api --host 127.0.0.1", startedAt: "eng", executable: "/usr/bin/acestep-api" };
      if (pid === 11) return { command: "next start --hostname 127.0.0.1", startedAt: "app", executable: "/usr/bin/node" };
      return null;
    };
    const signaled: number[] = [];
    io.signal = (pid) => signaled.push(pid);
    expect(await run(["update"], io)).toBe(0);
    expect(signaled).toEqual(expect.arrayContaining([9, 10, 11]));
    expect(io.execs).toEqual(updateCommands());
    expect(io.spawned).toBe(1);
    expect(io.out).toMatch(/Stopping Wavesmith/);
    expect(io.out).toMatch(/Starting Wavesmith again/);
    expect(JSON.stringify(io.execs)).not.toMatch(/\.env/);
  });
});

describe("uninstall leftovers", () => {
  it("boots out the login item even when launchctl fails", async () => {
    const io = fakeIo();
    io.exec = (command, args) => {
      io.execs.push([command, ...args]);
      return { code: command === "launchctl" ? 1 : 0 };
    };
    expect(await run(["uninstall"], io)).toBe(0);
    expect(io.execs.some((row) => row[0] === "launchctl" && row[1] === "bootout")).toBe(true);
  });

  it("removes the PATH lines and the configured data and engine directories", async () => {
    const io = fakeIo();
    io.platform = "linux";
    io.written[`${io.root}/.env`] = "DATA_DIR=/Users/ada/Wavesmith/data\nENGINE_DIR=/Users/ada/Wavesmith/engine/ACE-Step-1.5\n";
    io.written[`${io.home}/.zprofile`] = 'export A=1\n# Wavesmith\nexport PATH="$HOME/.local/bin:$PATH"\nexport B=2\n';
    io.written[`${io.home}/.bash_profile`] = "# Wavesmith\nexport PATH=\"$HOME/.local/bin:$PATH\"\n";
    expect(await run(["uninstall", "--delete-data", "--delete-weights"], io)).toBe(0);
    expect(io.removed).toContain("/Users/ada/Wavesmith/data");
    expect(io.removed).toContain("/Users/ada/Wavesmith/engine/ACE-Step-1.5");
    expect(io.removed).not.toContain("/Users/ada/Wavesmith/songs");
    expect(io.removed).not.toContain("/Users/ada/Wavesmith");
    expect(io.removed).not.toContain(`${io.root}/.env`);
    expect(io.execs.some((row) => row[0] === "launchctl")).toBe(false);
    expect(io.written[`${io.home}/.zprofile`]).toBe("export A=1\nexport B=2\n");
    expect(io.written[`${io.home}/.bash_profile`]).not.toMatch(/Wavesmith/);
    expect(
      resolveConfiguredDir("/Users/ada/Wavesmith", "DATA_DIR=./library\n", "DATA_DIR", "data", {}),
    ).toBe("/Users/ada/Wavesmith/library");
    expect(stripWavesmithPath("keep\n# Wavesmith\nexport PATH=\"$HOME/.local/bin:$PATH\"\n")).toBe("keep\n");
  });

  it("refuses to delete /, home, an ancestor, a symlink to home, or a .. path", async () => {
    const ancestor = realTempDir("wavesmith-home-");
    const home = path.join(ancestor, "ada");
    const root = path.join(home, "Wavesmith");
    fs.mkdirSync(root, { recursive: true });
    const link = path.join(ancestor, "link-home");
    fs.symlinkSync(home, link);
    const cases: { key: "DATA_DIR" | "ENGINE_DIR" | "WAVESMITH_STATE_DIR"; value: string; flags: string[] }[] = [];
    for (const key of ["DATA_DIR", "ENGINE_DIR", "WAVESMITH_STATE_DIR"] as const) {
      const flags = key === "DATA_DIR" ? ["--delete-data"] : key === "ENGINE_DIR" ? ["--delete-weights"] : [];
      cases.push(
        { key, value: "/", flags },
        { key, value: home, flags },
        { key, value: ancestor, flags },
        { key, value: link, flags },
        { key, value: `${root}/../../..`, flags },
      );
    }
    try {
      for (const item of cases) {
        const io = fakeIo();
        io.home = home;
        io.root = root;
        io.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
        io.env = { ...io.env, [item.key]: item.value };
        const code = await run(["uninstall", ...item.flags], io);
        expect(code, `${item.key}=${item.value}`).toBe(1);
        expect(io.removed, `${item.key}=${item.value}`).not.toContain("/");
        expect(io.removed, `${item.key}=${item.value}`).not.toContain(home);
        expect(io.removed, `${item.key}=${item.value}`).not.toContain(ancestor);
        expect(io.removed, `${item.key}=${item.value}`).not.toContain(link);
        expect(io.removed, `${item.key}=${item.value}`).not.toContain(item.value);
        expect(io.err, `${item.key}=${item.value}`).toMatch(/Refusing to delete/);
        expect(fs.existsSync(home)).toBe(true);
      }
      const marked = path.join(ancestor, "songs");
      fs.mkdirSync(marked);
      fs.writeFileSync(path.join(marked, "setup-progress.json"), installerProgress());
      fs.writeFileSync(path.join(marked, "root"), "/some/path\n");
      const markedIo = fakeIo();
      markedIo.home = home;
      markedIo.root = root;
      markedIo.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
      markedIo.env = { ...markedIo.env, DATA_DIR: marked };
      expect(hasWavesmithMarker(marked)).toBe(true);
      expect(await run(["uninstall", "--delete-data"], markedIo)).toBe(1);
      expect(markedIo.removed).not.toContain(marked);
      const music = path.join(home, "Music");
      fs.mkdirSync(music);
      fs.writeFileSync(path.join(music, "setup-progress.json"), installerProgress());
      const musicIo = fakeIo();
      musicIo.home = home;
      musicIo.root = root;
      musicIo.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
      musicIo.env = { ...musicIo.env, DATA_DIR: music };
      expect(await run(["uninstall", "--delete-data"], musicIo)).toBe(1);
      expect(musicIo.removed).not.toContain(music);
      expect(fs.existsSync(music)).toBe(true);
      const inside = path.join(home, "wavesmith-songs");
      fs.mkdirSync(inside);
      fs.writeFileSync(path.join(inside, "setup-progress.json"), installerProgress());
      const insideIo = fakeIo();
      insideIo.home = home;
      insideIo.root = root;
      insideIo.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
      insideIo.env = { ...insideIo.env, DATA_DIR: inside };
      expect(await run(["uninstall", "--delete-data"], insideIo)).toBe(0);
      expect(insideIo.removed).toContain(inside);
      const weak = path.join(ancestor, "weak");
      fs.mkdirSync(weak);
      fs.writeFileSync(path.join(weak, "setup-progress.json"), "{\"running\":false}");
      fs.writeFileSync(path.join(weak, "root"), "/Users/ada/Wavesmith\n");
      expect(hasWavesmithMarker(weak)).toBe(false);
      const weakIo = fakeIo();
      weakIo.home = home;
      weakIo.root = root;
      weakIo.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
      weakIo.env = { ...weakIo.env, DATA_DIR: weak };
      expect(await run(["uninstall", "--delete-data"], weakIo)).toBe(1);
      expect(weakIo.removed).not.toContain(weak);
      expect(classifyDelete("/", { home, root, env: {} }).ok).toBe(false);
    } finally {
      fs.rmSync(ancestor, { recursive: true, force: true });
    }
  });

  it("refuses system directories and outside-home trees on a fake root", () => {
    expect(isDeniedSystemPath("/opt/local", ["/opt/local/wavesmith"])).toBe(true);
    expect(isDeniedSystemPath("/Users/ada/Wavesmith", [])).toBe(false);
    for (const name of ["home", "root", "mnt", "srv", "boot"]) {
      expect(isDeniedSystemPath(`/${name}`, []), name).toBe(true);
    }

    // A Mac has a real /opt/homebrew, so what matters is that the real disk is the same afterwards.
    const realDisk = () =>
      [...SYSTEM_DIR_NAMES, "usr/local", "opt/homebrew"].map((name) => [
        name,
        fs.existsSync(`/${name}`),
        fs.existsSync(`/${name}/setup-progress.json`),
      ]);
    const before = realDisk();
    const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-fakeroot-"));
    const home = "/Users/ada";
    const install = "/Users/ada/Wavesmith";
    const layout = [
      ...SYSTEM_DIR_NAMES.map((name) => name),
      "private/tmp",
      "private/var",
      "private/etc",
      "usr/local",
      "opt/homebrew",
      "Library/Application Support",
      "System/Library",
      "var/folders/xx",
      "Users/ada/Wavesmith/data",
      "Users/ada/Wavesmith/engine/ACE-Step-1.5/checkpoints",
      "Users/ada/Library/Application Support/Wavesmith",
      "Users/ada/Music/Custom",
      "Users/ada/wavesmith-songs",
    ];
    for (const rel of layout) fs.mkdirSync(path.join(fakeRoot, rel), { recursive: true });
    const io = fakeDeleteIO(fakeRoot);
    const ctx = { home, root: install, env: {} as Record<string, string | undefined>, io };
    try {
      for (const name of SYSTEM_DIR_NAMES) {
        const dir = `/${name}`;
        expect(classifyDelete(dir, ctx).ok, `${dir} without a marker`).toBe(false);
        writeFakeMarker(fakeRoot, dir);
        expect(hasWavesmithMarker(dir, io), dir).toBe(true);
        const planted = classifyDelete(dir, { ...ctx, env: { DATA_DIR: dir } });
        expect(planted.ok, `${dir} with a marker`).toBe(false);
        if (name === "Users") expect(planted.message).toMatch(/home or the Wavesmith install/);
        else expect(planted.message).toMatch(/system folder/);
      }
      for (const dir of ["/private/tmp", "/private/var", "/private/etc"]) {
        writeFakeMarker(fakeRoot, dir);
        expect(classifyDelete(dir, { ...ctx, env: { DATA_DIR: dir } }).ok, dir).toBe(false);
      }
      const outside = [
        "/usr/local",
        "/opt/homebrew",
        "/Library/Application Support",
        "/System/Library",
        "/var/folders/xx",
      ];
      for (const dir of outside) {
        writeFakeMarker(fakeRoot, dir);
        expect(hasWavesmithMarker(dir, io), dir).toBe(true);
        for (const key of ["DATA_DIR", "ENGINE_DIR", "WAVESMITH_STATE_DIR"] as const) {
          const verdict = classifyDelete(dir, { ...ctx, env: { [key]: dir } });
          expect(verdict.ok, `${key}=${dir}`).toBe(false);
          expect(verdict.message, dir).toMatch(/outside your home folder/);
        }
      }
      expect(classifyDelete(`${install}/data`, ctx).ok).toBe(true);
      expect(classifyDelete(`${install}/engine/ACE-Step-1.5/checkpoints`, ctx).ok).toBe(true);
      expect(classifyDelete(`${home}/Library/Application Support/Wavesmith`, ctx).ok).toBe(true);
      const custom = `${home}/Music/Custom`;
      expect(classifyDelete(custom, { ...ctx, env: { DATA_DIR: custom } }).ok).toBe(false);
      writeFakeMarker(fakeRoot, custom);
      expect(classifyDelete(custom, { ...ctx, env: { DATA_DIR: custom } }).ok).toBe(false);
      const named = `${home}/wavesmith-songs`;
      writeFakeMarker(fakeRoot, named);
      expect(classifyDelete(named, { ...ctx, env: { DATA_DIR: named } }).ok).toBe(true);
      expect(classifyDelete(install, ctx).ok).toBe(false);
      expect(fs.existsSync("/usr/local/setup-progress.json")).toBe(false);
      expect(fs.existsSync("/opt/homebrew/setup-progress.json")).toBe(false);
      expect(realDisk()).toEqual(before);
    } finally {
      fs.rmSync(fakeRoot, { recursive: true, force: true });
    }
  });

  it("guards a home reached through a symlink the same way", async () => {
    const base = realTempDir("wavesmith-alias-");
    fs.mkdirSync(path.join(base, "real", "ada", "Wavesmith", "scripts"), { recursive: true });
    fs.symlinkSync(path.join(base, "real"), path.join(base, "alias"));
    const realHome = path.join(base, "real", "ada");
    const home = path.join(base, "alias", "ada");
    const root = path.join(home, "Wavesmith");
    const songs = path.join(home, "wavesmith-songs");
    fs.mkdirSync(songs);
    fs.writeFileSync(path.join(songs, "setup-progress.json"), installerProgress());
    const launcher = path.join(home, ".local", "bin", "wavesmith");
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.symlinkSync(path.join(root, "scripts"), launcher);
    const uninstall = async (dataDir: string) => {
      const io = fakeIo();
      io.home = home;
      io.root = root;
      io.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
      io.env = { ...io.env, DATA_DIR: dataDir };
      return { code: await run(["uninstall", "--delete-data"], io), removed: io.removed };
    };
    try {
      for (const spelling of [home, realHome]) {
        const refused = [spelling, path.dirname(spelling), path.join(spelling, "Wavesmith")];
        for (const dir of refused) {
          const result = await uninstall(dir);
          expect(result.code, dir).toBe(1);
          for (const file of result.removed) expect(refused.map((item) => fs.realpathSync(item))).not.toContain(file);
        }
      }
      const kept = await uninstall(songs);
      expect(kept.code).toBe(0);
      expect(kept.removed).toContain(path.join(realHome, "wavesmith-songs"));
      expect(kept.removed).toContain(launcher);
      const stranger = path.join(home, "stranger");
      fs.symlinkSync(songs, stranger);
      expect(classifyDelete(stranger, { home, root, env: {} }).ok).toBe(false);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("refuses the checkout when its name is typed in another case", () => {
    const home = realTempDir("wavesmith-case-");
    const root = path.join(home, "Wavesmith");
    const typed = path.join(home, "wavesmith");
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "setup-progress.json"), installerProgress());
    try {
      // On a disk that ignores case this is the checkout. Elsewhere it does not exist and has no marker.
      expect(classifyDelete(typed, { home, root, env: { DATA_DIR: typed } }).ok).toBe(false);
      if (fs.existsSync(typed)) {
        expect(classifyDelete(typed, { home, root, env: { DATA_DIR: typed } }).message).toMatch(/That is the Wavesmith folder/);
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("unlinks the pid and lock in a custom state dir without deleting the dir", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-state-"));
    const pid = path.join(dir, "wavesmith.pid");
    const lock = path.join(dir, "start.lock");
    const other = path.join(dir, "notes.txt");
    fs.writeFileSync(pid, "{}\n");
    fs.mkdirSync(lock);
    fs.writeFileSync(other, "keep\n");
    const previous = process.env.WAVESMITH_STATE_DIR;
    process.env.WAVESMITH_STATE_DIR = dir;
    const home = "/home/ada";
    const root = "/home/ada/Wavesmith";
    const env = { WAVESMITH_STATE_DIR: dir };
    try {
      expect(classifyDelete(dir, { home, root, env }).ok).toBe(false);
      expect(classifyDelete(other, { home, root, env }).ok).toBe(false);
      expect(classifyDelete(pid, { home, root, env }).ok).toBe(true);
      expect(classifyDelete(lock, { home, root, env }).ok).toBe(true);
      const io = realIo();
      io.remove(pid);
      io.remove(lock);
      io.remove(dir);
      expect(fs.existsSync(pid)).toBe(false);
      expect(fs.existsSync(lock)).toBe(false);
      expect(fs.existsSync(dir)).toBe(true);
      expect(fs.existsSync(other)).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.WAVESMITH_STATE_DIR;
      else process.env.WAVESMITH_STATE_DIR = previous;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a forged marker on standard home folders", async () => {
    const home = realTempDir("wavesmith-home-");
    const root = path.join(home, "Wavesmith");
    fs.mkdirSync(root);
    const folders = [
      "Library",
      "Documents",
      "Desktop",
      "Downloads",
      "Music",
      "Movies",
      "Pictures",
      "Public",
      "Applications",
      ".ssh",
      ".gnupg",
      ".config",
      ".local",
      ".cache",
      "iCloud Drive",
      "Library/Application Support",
      "Library/Mobile Documents",
      "Library/Mobile Documents/com~apple~CloudDocs",
    ];
    try {
      for (const rel of folders) {
        const dir = path.join(home, rel);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "setup-progress.json"), installerProgress());
        expect(hasWavesmithMarker(dir), rel).toBe(true);
        for (const key of ["DATA_DIR", "ENGINE_DIR", "WAVESMITH_STATE_DIR"] as const) {
          const flags = key === "DATA_DIR" ? ["--delete-data"] : key === "ENGINE_DIR" ? ["--delete-weights"] : [];
          const io = fakeIo();
          io.home = home;
          io.root = root;
          io.stateDir = path.join(home, "Library", "Application Support", "Wavesmith");
          io.env = { ...io.env, [key]: dir };
          expect(classifyDelete(dir, { home, root, env: { [key]: dir } }).ok, `${key}=${rel}`).toBe(false);
          expect(await run(["uninstall", ...flags], io), `${key}=${rel}`).toBe(1);
          expect(io.removed, `${key}=${rel}`).not.toContain(dir);
          expect(fs.existsSync(dir), rel).toBe(true);
        }
      }
      const app = path.join(home, "Applications", "Wavesmith.app");
      fs.mkdirSync(app);
      expect(classifyDelete(app, { home, root, env: {} }).ok).toBe(true);
      const state = path.join(home, ".local", "state", "wavesmith");
      fs.mkdirSync(state, { recursive: true });
      expect(classifyDelete(state, { home, root, env: {} }).ok).toBe(true);
      const nested = path.join(home, "Music", "Wavesmith");
      fs.mkdirSync(nested);
      fs.writeFileSync(path.join(nested, "setup-progress.json"), installerProgress());
      expect(classifyDelete(nested, { home, root, env: { DATA_DIR: nested } }).ok).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("refuses uninstall when the checkout is home or contains home", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-checkout-"));
    const data = path.join(home, "data");
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, "songs.txt"), "keep\n");
    try {
      expect(checkoutBlocksUninstall(home, home)).toBe(true);
      const same = fakeIo();
      same.home = home;
      same.root = home;
      same.stateDir = path.join(home, ".local", "state", "wavesmith");
      expect(await run(["uninstall", "--delete-data"], same)).toBe(1);
      expect(same.removed).toEqual([]);
      expect(same.err).toMatch(/home folder/);
      expect(fs.existsSync(data)).toBe(true);
      expect(classifyDelete(data, { home, root: home, env: {} }).ok).toBe(false);

      const parent = path.dirname(home);
      expect(checkoutBlocksUninstall(home, parent)).toBe(true);
      const above = fakeIo();
      above.home = home;
      above.root = parent;
      above.stateDir = path.join(home, ".local", "state", "wavesmith");
      expect(await run(["uninstall", "--delete-data", "--delete-weights"], above)).toBe(1);
      expect(above.removed).toEqual([]);
      expect(fs.existsSync(home)).toBe(true);
      expect(fs.existsSync(data)).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("unlinks a known Wavesmith symlink and leaves the target", () => {
    const home = realTempDir("wavesmith-link-");
    const root = path.join(home, "Wavesmith");
    const secrets = path.join(home, ".ssh");
    const realState = path.join(home, "real-state");
    const xdgLink = path.join(home, "xdg-link");
    fs.mkdirSync(root);
    fs.mkdirSync(secrets);
    fs.writeFileSync(path.join(secrets, "keep"), "secret\n");
    fs.mkdirSync(path.join(realState, "wavesmith"), { recursive: true });
    fs.writeFileSync(path.join(realState, "wavesmith", "keep"), "state\n");
    fs.symlinkSync(realState, xdgLink);
    const stateLink = path.join(home, ".local", "state", "wavesmith");
    fs.mkdirSync(path.dirname(stateLink), { recursive: true });
    fs.symlinkSync(secrets, stateLink);
    const env = { XDG_STATE_HOME: xdgLink };
    const inspect = {
      realpath: (target: string) => fs.realpathSync(target),
      isSymlink: (target: string) => fs.lstatSync(target).isSymbolicLink(),
    };
    try {
      const shown = planUninstall({
        root,
        home,
        stateDir: path.join(xdgLink, "wavesmith"),
        deleteData: false,
        deleteWeights: false,
        dataDir: path.join(root, "data"),
        engineDir: path.join(root, "engine", "ACE-Step-1.5"),
        inspect,
      });
      expect(shown.remove).toContain(path.join(realState, "wavesmith"));
      expect(shown.remove).not.toContain(secrets);
      const linked = planUninstall({
        root,
        home,
        stateDir: stateLink,
        deleteData: false,
        deleteWeights: false,
        dataDir: path.join(root, "data"),
        engineDir: path.join(root, "engine", "ACE-Step-1.5"),
        inspect,
      });
      expect(linked.remove).not.toContain(secrets);
      expect(linked.remove).not.toContain(stateLink);
      expect(linked.unlink.map((item) => item.link)).toContain(stateLink);
      expect(linked.unlink.find((item) => item.link === stateLink)?.target).toBe(fs.realpathSync(secrets));
      expect(linked.notes.join("\n")).toMatch(/which stays/);

      const verdict = classifyDelete(stateLink, { home, root, env });
      expect(verdict.unlinkOnly).toBe(true);
      expect(classifyDelete(secrets, { home, root, env }).ok).toBe(false);
      commitDelete(stateLink, verdict);
      expect(fs.existsSync(stateLink)).toBe(false);
      expect(fs.existsSync(path.join(secrets, "keep"))).toBe(true);
      expect(fs.existsSync(path.join(realState, "wavesmith", "keep"))).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

function writeFakeMarker(fakeRoot: string, virtualDir: string): void {
  const rel = virtualDir.replace(/^\//, "");
  fs.writeFileSync(path.join(fakeRoot, rel, "setup-progress.json"), installerProgress());
}

/** Map virtual absolute paths onto a temp directory. realpath never leaves that directory. */
function fakeDeleteIO(fakeRoot: string): DeleteIO {
  const root = path.resolve(fakeRoot);
  const toHost = (virtual: string) => {
    const abs = path.posix.resolve(virtual);
    if (abs === "/") return root;
    return path.join(root, abs.slice(1));
  };
  const toVirtual = (hostPath: string) => {
    const rel = path.relative(root, path.resolve(hostPath));
    if (rel === "") return "/";
    if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`escaped fake root: ${hostPath}`);
    return `/${rel.split(path.sep).join("/")}`;
  };
  return {
    realpathSync(target: string) {
      return toVirtual(fs.realpathSync(toHost(target)));
    },
    lstatSync(target: string) {
      return fs.lstatSync(toHost(target));
    },
    statSync(target: string) {
      return fs.statSync(toHost(target));
    },
    readFileSync(target: string, encoding: "utf8") {
      return fs.readFileSync(toHost(target), encoding);
    },
  };
}
