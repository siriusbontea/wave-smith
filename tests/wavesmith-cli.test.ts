/**
 * wavesmith's command decisions: arguments, the pid lock, ports, and doctor.
 * The machine is a fake. Nothing here binds a port or shells out.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "../cli/args.ts";
import { doctorChecks, doctorFailed, NODE_MIN, nodeMajor } from "../cli/doctor.ts";
import { childEnv, folderProblem, loadEnv, loadEnvFile, readEnvFiles } from "../cli/envfile.ts";
import { parseBtime, parseKernProcStart, parseDeletedExecutable, parseLsofExecutable, parseProcStatStart, readProcessIdentity, isOurProcess, isUnprovenLinuxStart, isUnprovenLocalStart, SUPERVISOR_MARKER, type ProcessIdentity } from "../cli/identity.ts";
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
import { setupCommand } from "../cli/setup-command.ts";
import { decideStart, parsePid, portFrom, serializePid } from "../cli/pid.ts";
import { lastLines, planUninstall, resolveConfiguredDir, stripWavesmithPath, updateCommands } from "../cli/plans.ts";
import { addressesOnPort, assessPort, parseLoopbackPids, parseLsof, parseProcNet, parseSs } from "../cli/ports.ts";
import { realIo } from "../cli/real-io.ts";
import { run } from "../cli/run.ts";
import { describeListener, isOpener, readRunningApp, type PortListener } from "../cli/running-copy.ts";
import { cacheFolders, sizeText, uninstallReport } from "../cli/uninstall-report.ts";
import { engineEnvironment } from "../cli/supervise.ts";
import { engineInstalled } from "@/lib/engine/paths";
import { env as appEnv } from "@/lib/env";
import { readSetupStatus, STALE_AFTER_MS } from "@/lib/setup/status";
import { fakeIo } from "./fake-cli-io";
import { waitFor } from "./wait";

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
  fs.writeFileSync(file, 'process.stdout.write("up\\n");\nsetTimeout(() => {}, 120000);\n');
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

describe("the installer line", () => {
  const line = "cd ~/Wavesmith && ./scripts/install.sh";

  it("doctor looks for the engine's program, and for its models", async () => {
    const program = "/Users/ada/Wavesmith/engine/ACE-Step-1.5/.venv/bin/acestep-api";
    const here = fakeIo({ exists: (file) => file === program });
    expect(await run(["doctor"], here)).toBe(0);
    expect(here.out).toContain("OK    Engine program");
    // An environment folder without the program: an install that was cut short.
    const cut = fakeIo({ exists: (file) => file.endsWith("/.venv") });
    expect(await run(["doctor"], cut)).toBe(1);
    // Starting it would make uv fetch gigabytes in the background.
    const skipped: string[] = [];
    cut.spawnSupervisor = (extra) => skipped.push(extra.WAVESMITH_SKIP_ENGINE ?? "");
    expect(await run(["start"], cut)).toBe(0);
    expect(skipped).toEqual(["1"]);
    expect(cut.out).toContain(`FAIL  Engine program\n      The music engine is not in Wavesmith's folder, or not completely.\n      Fix: ${line}\n`);
    const elsewhere = fakeIo({ exists: (file) => file === "/Users/ada/engine-wavesmith/.venv/bin/acestep-api" });
    elsewhere.written["/Users/ada/Wavesmith/.env"] = "ENGINE_DIR=/Users/ada/engine-wavesmith\n";
    expect(await run(["doctor"], elsewhere)).toBe(0);
    const hosted = fakeIo({ exists: () => false, weightsPresent: () => false, hostedEngine: () => ({ name: "Google Lyria", keyEnv: "GEMINI_API_KEY", hasKey: true }) });
    expect(await run(["doctor"], hosted)).toBe(0);
    expect(hosted.out).toContain("Google Lyria does not need it");
  });

  it("doctor on Linux names no Homebrew, and in demo mode asks for no engine", async () => {
    const nothing = { ok: false, version: "" };
    const linux = fakeIo({ platform: "linux", exists: () => false, weightsPresent: () => false, command: () => nothing });
    expect(await run(["doctor"], linux)).toBe(1);
    expect(linux.out).not.toMatch(/brew/i);
    expect(linux.out).toContain("sudo apt-get install ffmpeg");
    expect(linux.out).toContain("FAIL  Engine program");
    const demo = fakeIo({ platform: "linux", exists: () => false, weightsPresent: () => false, command: (name) => (["node", "pnpm", "git"].includes(name) ? { ok: true, version: "v22.24.0" } : nothing) });
    demo.written[`${demo.root}/.env`] = "MOCK_ENGINE=1\n";
    expect(await run(["doctor"], demo)).toBe(0);
    expect(demo.out).toContain("Demo mode does not need it.");
    expect(await run(["start"], demo)).toBe(0);
    expect(demo.err).toBe("");
  });

  it("doctor asks for the Node that pnpm needs", async () => {
    const failsWith = async (version: string) => (await run(["doctor"], fakeIo({ command: () => ({ ok: true, version }) }))) !== 0;
    expect(await failsWith(`v${NODE_MIN}.0`)).toBe(false);
    expect(await failsWith("v26.0.0")).toBe(false);
    expect(await failsWith("v22.12.0")).toBe(true);
  });

  it("start names it when the engine is missing", async () => {
    const io = fakeIo({ exists: () => false });
    expect(await run(["start"], io)).toBe(0);
    expect(io.err).toContain(`Fix: ${line}\n`);
    expect(setupCommand("/Users/ada/Wavesmith", "/Users/ada")).toBe(line);
  });
});

describe("a port that is taken", () => {
  it("leftover setup page: start says what works, and stop does it", async () => {
    let open = true;
    const io = fakeIo({
      listenAddresses: () => (open ? ["127.0.0.1"] : []),
      setupPage: () => (open ? "open" : "none"),
      closeSetupPage: () => {
        open = false;
      },
    });
    io.written[`${io.root}/data/setup-progress.json`] = installerProgress().replace('"done"', '"failed"');
    expect(await run(["start"], io)).toBe(1);
    expect(io.spawned).toBe(0);
    expect(io.err).toContain("The page of a setup that did not finish is still open on port 3000.\nFix: wavesmith stop, then: wavesmith start\n");
    expect(io.err).toContain("cd ~/Wavesmith && ./scripts/install.sh");
    expect(await run(["stop"], io)).toBe(0);
    expect(io.out).toContain("The setup page is closed.");
    expect(await run(["start"], io)).toBe(0);
    expect(io.spawned).toBe(1);
  });

  it("leftover setup page: a setup that is still running is not called unfinished", async () => {
    const io = fakeIo({ listenAddresses: () => ["127.0.0.1"], setupPage: () => "open" });
    io.written[`${io.root}/data/setup-progress.json`] = installerProgress().replace('"running":false', '"running":true');
    expect(await run(["start"], io)).toBe(1);
    expect(io.err).toContain("wait until the installer has finished");
  });

  it("leftover setup page: one that is not proven to be ours is left alone, and the rest is stopped", async () => {
    const closed: string[] = [];
    const io = fakeIo({ listenAddresses: () => ["127.0.0.1"], setupPage: () => "unproven", closeSetupPage: () => closed.push("page") });
    expect(await run(["start"], io)).toBe(1);
    expect(io.spawned).toBe(0);
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({ supervisorPid: 9, enginePid: null, appPid: null, port: 3000, startedAt: "sup", engineStartedAt: null, appStartedAt: null });
    io.processIdentity = () => ({ command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" });
    const signaled: number[] = [];
    io.signal = (pid) => signaled.push(pid);
    expect(await run(["stop"], io)).toBe(1);
    expect(signaled).toEqual([9]);
    expect(closed).toEqual([]);
  });

  it("another program: does not send the person to wavesmith stop", async () => {
    const io = fakeIo({ listenAddresses: () => ["127.0.0.1"] });
    expect(await run(["start"], io)).toBe(1);
    expect(io.err).toContain("by a program that Wavesmith did not open");
    expect(io.err).not.toContain("wavesmith stop");
  });

  it("an app whose supervisor is gone: stop finds it by its record, and start ends it and starts again", async () => {
    const left = () => {
      let alive = true;
      const io = fakeIo({ listenAddresses: () => (alive ? ["127.0.0.1"] : []) });
      io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({ supervisorPid: 9, enginePid: null, appPid: 11, port: 3000, startedAt: "sup", engineStartedAt: null, appStartedAt: "app" });
      io.processIdentity = (pid) => (alive && pid === 11 ? { command: "pnpm exec next start --hostname 127.0.0.1", startedAt: "app", executable: "/usr/bin/pnpm" } : null);
      const signaled: number[] = [];
      io.signal = (pid) => {
        signaled.push(pid);
        alive = false;
      };
      return { io, signaled };
    };
    const stop = left();
    expect(await run(["stop"], stop.io)).toBe(0);
    expect(stop.signaled).toEqual([11]);
    const start = left();
    expect(await run(["start"], start.io)).toBe(0);
    expect(start.signaled).toEqual([11]);
    expect(start.io.spawned).toBe(1);
    expect(start.io.out).toContain("Part of an earlier Wavesmith was still running. Restarting it.\n");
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
        expect(io.out + io.err, command).toMatch(/Fix: change the time zone back.*wavesmith stop\nIf you can't, and you know that it is Wavesmith, end it: kill 9\n/);
        expect(io.out + io.err, command).not.toMatch(/restart (this|the) computer/);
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
    const identity = await waitFor(
      () => {
        const found = readProcessIdentity(child.pid as number);
        expect(found?.executable).toMatch(/\/(sleep|coreutils|busybox)$/);
        return found;
      },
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

describe("a copy that is already running", () => {
  const app = (build: string | null, setupCommand: string | null = "cd ~/Wavesmith && ./scripts/install.sh") => ({ build, setupCommand });
  /** A copy on record, that answers with this build. The disk has "build-1". */
  function running(build: string | null, more: Partial<CliIo> = {}) {
    let alive = true;
    const io = fakeIo({
      listenAddresses: () => (alive ? ["127.0.0.1"] : []),
      runningApp: async () => app(build),
      songInProgress: async () => false,
      downloadInProgress: async () => false,
      ...more,
    });
    io.written[`${io.stateDir}/wavesmith.pid`] = serializePid({
      supervisorPid: 7, enginePid: null, appPid: null, port: 3000, startedAt: "sup", engineStartedAt: null, appStartedAt: null,
    });
    io.processIdentity = (pid) => (alive && pid === 7 ? { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" } : null);
    io.signal = () => (alive = false);
    return io;
  }
  const listener = (more: Partial<PortListener> = {}): PortListener => ({ pid: 812, ours: true, elsewhere: false, opener: { pid: 700, startedAt: "sup", children: [{ pid: 701, startedAt: "eng" }] }, ...more });
  /** The same without its record. */
  const lost = (more: Partial<CliIo> = {}) =>
    fakeIo({ listenAddresses: () => ["127.0.0.1"], runningApp: async () => app(null, null), loopbackListeners: () => [listener()], ...more });
  const nextServer = { command: "next-server (v16.2.9)", startedAt: "app", executable: "/usr/bin/node" };
  /** The same, with processes that end when they are asked to: the app 812, pnpm above it, and the start process 700 with an engine 701. */
  function lostAlive({ build = "build-0" as string | null, more = {} as Partial<CliIo> } = {}) {
    const living = new Map<number, ProcessIdentity>([
      [812, nextServer],
      [700, { command: "node cli/main.ts __supervise", startedAt: "sup", executable: "/usr/bin/node" }],
      [701, { command: "uv run acestep-api", startedAt: "eng", executable: "/usr/bin/uv" }],
    ]);
    const signaled: [number, string][] = [];
    const io = lost({
      listenAddresses: () => (living.has(812) ? ["127.0.0.1"] : []),
      loopbackListeners: () => (living.has(812) ? [listener()] : null),
      runningApp: async () => (living.has(812) ? app(build) : null),
      processIdentity: (pid) => living.get(pid) ?? null,
      signalOnly: (pid, signal) => {
        signaled.push([pid, signal]);
        // The start process ends what it started.
        for (const gone of pid === 700 ? [700, 701, 812] : [pid]) living.delete(gone);
      },
      ...more,
    });
    return { io, signaled, living };
  }

  it.each([["another build", "build-0"], ["no build, as an older version", null]])(
    "start restarts an older running copy, and open opens the new page: %s",
    async (_what, build) => {
      for (const command of ["start", "open"]) {
        const io = running(build);
        const pages: (string | undefined)[] = [];
        const spawn = io.spawnSupervisor;
        io.spawnSupervisor = (extra) => {
          pages.push(extra.WAVESMITH_NO_OPEN);
          return spawn(extra);
        };
        await run(["status"], io);
        // The menu bar app shows this line alone.
        expect(io.out.split("\n")[0]).toBe("An older Wavesmith is running.");
        expect(io.out).toContain("Fix: wavesmith start\n");
        io.out = "";
        expect(await run(["doctor"], io)).toBe(1);
        expect(io.out).toContain("FAIL  Running copy");
        io.out = "";
        expect(await run([command], io), command).toBe(0);
        expect(io.err).toBe("");
        expect(io.out).toBe("Wavesmith was updated while it was running. Restarting it.\nWavesmith is ready at http://127.0.0.1:3000\n");
        // The background process opens the page when it answers.
        expect([io.spawned, pages], command).toEqual([1, ["0"]]);
      }
    },
  );

  it("waits while a song is being made, and says how to go on", async () => {
    for (const command of ["start", "open"]) {
      for (const io of [running("build-0"), lostAlive().io]) {
        const asked: number[] = [];
        io.songInProgress = async (port) => asked.push(port) > 0;
        const refuse = () => {
          throw new Error("signalled");
        };
        Object.assign(io, { signal: refuse, signalOnly: refuse });
        expect(await run([command], io), command).toBe(1);
        expect(io.err).toContain("it is making a song right now, so it was left running.\n");
        expect(io.err).toContain(`When the song is done, run: wavesmith ${command}\n`);
        expect(io.err).toContain("To end it now, and lose that song: wavesmith stop\n");
        expect([io.spawned, asked]).toEqual([0, [3000]]);
      }
    }
  });

  it("comes back beside a program that has the same port on another address", async () => {
    for (const command of ["start", "open", "update"]) {
      const { io, living } = lostAlive();
      io.listenAddresses = () => (living.has(812) ? ["127.0.0.1", "::1"] : ["::1"]);
      expect(await run([command], io), command).toBe(0);
      expect(io.spawned, command).toBe(1);
    }
    // A first start is refused as before.
    const first = fakeIo({ listenAddresses: () => ["::1"] });
    expect(await run(["start"], first)).toBe(1);
  });

  it("a restarted copy keeps the port it had", async () => {
    const io = running("build-0");
    const file = `${io.stateDir}/wavesmith.pid`;
    io.written[file] = io.written[file]!.replace("3000", "3183");
    const ports: (string | undefined)[] = [];
    io.spawnSupervisor = (extra) => {
      ports.push(extra.PORT);
      return 1;
    };
    expect(await run(["start"], io)).toBe(0);
    expect(ports).toEqual(["3183"]);
  });

  it("with the same build, start only says that it is running", async () => {
    const io = running("build-1");
    expect(await run(["start"], io)).toBe(0);
    expect(io.out).toContain("already running");
    await run(["doctor"], io);
    expect(io.out).not.toContain("Running copy");
    // One that is still starting gives no answer, and is not called old.
    const silent = Object.assign(running("x"), { runningApp: async () => null });
    expect(await run(["start"], silent)).toBe(0);
  });

  it("ends a lost copy that start opened, through the process that opened it", async () => {
    const { io, signaled, living } = lostAlive();
    expect(await run(["stop"], io)).toBe(0);
    expect(signaled).toEqual([[700, "SIGTERM"]]);
    expect(living.size).toBe(0);
    expect(io.out).toBe("Wavesmith stopped.\n");
    expect(io.err).toBe("");
    // Another process has the number of the start process by now: it is not signalled.
    const reused = lostAlive();
    reused.living.set(700, { command: "node cli/main.ts __supervise", startedAt: "later", executable: "/usr/bin/node" });
    reused.living.delete(812);
    reused.io.listenAddresses = () => ["127.0.0.1"];
    reused.io.loopbackListeners = () => [listener()];
    await run(["stop"], reused.io);
    expect(reused.signaled).toEqual([]);
    // One that does not end when it is asked to.
    const stuck = lostAlive();
    stuck.io.signalOnly = (pid, signal) => {
      stuck.signaled.push([pid, signal]);
      if (signal === "SIGKILL") stuck.living.delete(pid);
    };
    expect(await run(["stop"], stuck.io)).toBe(0);
    // The engine is only waited for.
    expect(stuck.signaled).toEqual([[700, "SIGTERM"], [700, "SIGKILL"], [812, "SIGKILL"]]);
    // And one that never ends is not called stopped.
    const never = lostAlive({ more: { signalOnly: () => {} } });
    expect(await run(["stop"], never.io)).toBe(1);
    expect(never.io.err).toContain("has not ended yet");
    expect(never.io.out).toBe("");
  });

  it("without its record, a copy that start opened is treated like one on record", async () => {
    const said: Record<string, string> = {
      start: "Wavesmith was updated while it was running. Restarting it.\nWavesmith is ready",
      open: "Wavesmith was updated while it was running. Restarting it.\nWavesmith is ready",
      update: "Stopping Wavesmith before the update.",
      status: "An older Wavesmith is running.\n",
      uninstall: "Wavesmith stopped.\n",
    };
    for (const [command, text] of Object.entries(said)) {
      const { io, signaled } = lostAlive();
      expect(await run([command], io), command).toBe(0);
      expect(io.out, command).toContain(text);
      expect(io.out + io.err, command).not.toMatch(/kill|restart (this|the) computer|record/);
      expect([signaled.length, io.spawned], command).toEqual([command === "status" ? 0 : 1, ["status", "uninstall"].includes(command) ? 0 : 1]);
    }
    const same = lostAlive({ build: "build-1" });
    expect(await run(["start"], same.io)).toBe(0);
    expect(await run(["open"], same.io)).toBe(0);
    expect(same.signaled).toEqual([]);
    expect(same.io.out).toContain("already running");
    await run(["doctor"], same.io);
    expect(same.io.out).not.toContain("Running copy");
  });

  it("leaves a copy started by hand alone, and names what ends it", async () => {
    for (const command of ["start", "stop", "update", "open", "uninstall"]) {
      const { io, signaled } = lostAlive({ more: { loopbackListeners: () => [listener({ opener: undefined })] } });
      expect(await run([command], io), command).toBe(1);
      expect(io.err, command).toContain("normal for a copy that was started another way, for example with pnpm dev");
      expect(io.err, command).toContain("If not, end it with: kill 812\n");
      expect(io.err, command).not.toMatch(/restart (this|the) computer/);
      expect([signaled, io.execs, io.spawned, io.out], command).toEqual([[], [], 0, ""]);
    }
  });

  it("leaves a copy alone that is not proven to be from this folder", async () => {
    for (const command of ["start", "stop", "update", "open", "uninstall"]) {
      const { io, signaled } = lostAlive({ more: { loopbackListeners: () => null } });
      expect(await run([command], io), command).toBe(1);
      expect(io.err, command).toContain("the record of it is gone");
      expect(io.err, command).toContain("If not, close the program that uses port 3000.");
      expect(io.err, command).not.toMatch(/restart (this|the) computer/);
      expect([signaled, io.execs, io.spawned, io.out], command).toEqual([[], [], 0, ""]);
    }
    const io = lost({ loopbackListeners: () => null });
    expect(await run(["doctor"], io)).toBe(1);
    expect(io.out).toContain("FAIL  Running copy");
    await run(["status"], io);
    expect(io.out).not.toContain("Wavesmith is not running");
  });

  it("tells the installer in one word how the copy is", async () => {
    const state = async (io: CliIo & { out: string }) => {
      expect(await run(["status", "--json"], io)).toBe(0);
      return JSON.parse(io.out);
    };
    expect(await state(fakeIo())).toEqual({ state: "stopped", port: 3000 });
    expect(await state(running("build-1"))).toEqual({ state: "running", port: 3000, busy: null });
    expect(await state(running(null))).toEqual({ state: "older", port: 3000, busy: null });
    expect(await state(lostAlive().io)).toEqual({ state: "older", port: 3000, busy: null });
    // And what it has to wait for before it stops that copy.
    expect(await state(running("build-1", { downloadInProgress: async () => true }))).toMatchObject({ busy: "download" });
    expect(await state(running(null, { songInProgress: async () => true }))).toMatchObject({ busy: "song" });
    expect(await state(lost({ loopbackListeners: () => null }))).toEqual({ state: "unsure", port: 3000 });
    expect(await state(lost({ loopbackListeners: () => [listener({ ours: false, elsewhere: true })] }))).toEqual({ state: "stopped", port: 3000 });
    expect(await state(fakeIo({ updateRunning: () => true }))).toEqual({ state: "updating", port: 3000 });
  });

  it("a copy from another folder stops only start", async () => {
    const other = {
      runningApp: async () => app("x", "cd ~/Other && ./scripts/install.sh"),
      loopbackListeners: () => [listener({ ours: false, elsewhere: true })],
    };
    const start = lost(other);
    expect(await run(["start"], start)).toBe(1);
    expect(start.err).toContain("from another folder");
    for (const command of ["stop", "update", "uninstall"]) expect(await run([command], lost(other)), command).toBe(0);
  });

  it("prints no kill line when no listener is proven to be this folder's Wavesmith", async () => {
    for (const listeners of [null, [listener({ ours: false })], [listener({ ours: false, elsewhere: true })]]) {
      for (const command of ["start", "status", "doctor"]) {
        const io = lost({ loopbackListeners: () => listeners });
        await run([command], io);
        expect(io.out + io.err, command).not.toMatch(/kill|812/);
        expect(io.out + io.err, command).toContain("close the program that uses port 3000.");
      }
    }
    // Two on the port: only the proven one is named.
    const two = lost({ loopbackListeners: () => [listener({ pid: 900, ours: false }), listener({ opener: undefined })] });
    await run(["status"], two);
    expect(two.out).toContain("kill 812\n");
    expect(two.out).not.toContain("900");
  });

  it("proves a listener by its program and its folder", () => {
    const node = "/opt/homebrew/Cellar/node/26.1.0/bin/node";
    const identity = (command: string, executable = node) => ({ command, startedAt: "1", executable });
    const seen = (more: Partial<Parameters<typeof describeListener>[0]> = {}) =>
      describeListener({ pid: 1, identity: identity("next-server (v16.2.9)"), folder: "/w", root: "/w", ...more });
    expect(seen()).toEqual({ pid: 1, ours: true, elsewhere: false });
    expect(seen({ identity: identity("node /w/node_modules/next/dist/bin/next start --port 3000") }).ours).toBe(true);
    expect(seen({ folder: "/other" })).toMatchObject({ ours: false, elsewhere: true });
    expect(seen({ folder: null })).toMatchObject({ ours: false, elsewhere: false });
    for (const other of [null, identity("node server.js"), identity("next-server (v16.2.9)", "/usr/bin/python3"), identity("vim next-server (v1)")]) {
      expect(seen({ identity: other }).ours).toBe(false);
    }
  });

  it("only this folder's own cli/main.ts, run by Node in this folder, is wavesmith start", () => {
    const opener = (command: string, { folder = "/a b/w" as string | null, executable = "/usr/bin/node" } = {}) =>
      isOpener({ identity: { command, startedAt: "1", executable }, folder, root: "/a b/w", realPath: (file) => file.replace("/link/", "/a b/w/") });
    for (const command of [
      "/usr/bin/node --experimental-strip-types /a b/w/cli/main.ts __supervise",
      "node --disable-warning=X --experimental-strip-types /a b/w/cli/main.ts start --foreground",
      "node\0--experimental-strip-types\0/a b/w/cli/main.ts\0__supervise",
      "/my tools/node /link/cli/main.ts start",
    ]) {
      expect(opener(command), command).toBe(true);
      expect(opener(command, { folder: "/other" }), command).toBe(false);
      expect(opener(command, { folder: null }), command).toBe(false);
      expect(opener(command, { executable: "/usr/bin/python3" }), command).toBe(false);
    }
    for (const command of [
      // Another tool's file of that name, also when it runs in this folder.
      "node /other/cli/main.ts start", "node\0/other/cli/main.ts\0start", "node cli/main.ts start",
      "node /other/watch.js /a b/w/cli/main.ts start", "zsh -c cat /a b/w/cli/main.ts start",
      "node /a b/w/cli/main.ts update", "node /a b/w/cli/main.ts", "node /a b/w/cli/main.ts.js start",
    ]) {
      expect(opener(command), command).toBe(false);
    }
  });

  it("the process proves what the record can't: it is ended, restarted and updated like one on record", async () => {
    // The zone changed since an older copy wrote its start time.
    const start = "Thu Dec 24 03:36:13 2026 UTC";
    const file = "/Users/ada/Library/Application Support/Wavesmith/wavesmith.pid";
    const unproven = (listeners?: PortListener[] | null) => {
      const made = lostAlive();
      made.living.set(700, { command: "node cli/main.ts __supervise", startedAt: start, localStartedAt: "Thu Dec 24 12:36:13 2026", executable: "/usr/bin/node" });
      const listed = listeners === undefined ? [listener({ opener: { pid: 700, startedAt: start, children: [{ pid: 701, startedAt: "eng" }] } })] : listeners;
      made.io.loopbackListeners = () => (made.living.has(812) ? listed : null);
      made.io.listenAddresses = (port) => (port === 3183 && made.living.has(812) ? ["127.0.0.1"] : []);
      made.io.written[file] = serializePid({ supervisorPid: 700, enginePid: null, appPid: null, port: 3183, startedAt: "Wed Dec 23 22:36:13 2026", engineStartedAt: null, appStartedAt: null });
      return made;
    };
    for (const [command, text] of [["stop", "Wavesmith stopped.\n"], ["start", "Wavesmith is ready at http://127.0.0.1:3183\n"], ["open", "Wavesmith is ready at http://127.0.0.1:3183\n"], ["update", "Wavesmith is updated, and it is running again.\n"]] as const) {
      const { io, signaled } = unproven();
      expect(await run([command], io), io.err).toBe(0);
      expect(signaled, command).toEqual([[700, "SIGTERM"]]);
      expect(io.out, command).toContain(text);
      expect(io.out + io.err, command).not.toMatch(/time zone|may still be running/);
    }
    const seen = unproven();
    await run(["status"], seen.io);
    expect(seen.io.out).toContain("An older Wavesmith is running.\nApp    http://127.0.0.1:3183\n");
    // The same build: nothing to do, and the record stays, because it knows the port.
    const same = unproven();
    same.io.runningApp = async () => app("build-1");
    expect(await run(["start"], same.io)).toBe(0);
    expect(same.io.out).toContain("already running at http://127.0.0.1:3183");
    expect([same.signaled, file in same.io.written]).toEqual([[], true]);
    // By hand, below a start that is not the one on record, or not to be told: as before.
    for (const listeners of [null, [listener({ opener: undefined })], [listener({ ours: false, elsewhere: true })], [listener({ opener: { pid: 750, startedAt: "x", children: [] } })]]) {
      for (const command of ["stop", "start", "update"]) {
        const { io, signaled } = unproven(listeners);
        expect(await run([command], io), command).toBe(1);
        expect(io.err, command).toContain("Fix: change the time zone back");
        expect([signaled, file in io.written, io.spawned, io.execs], command).toEqual([[], true, 0, []]);
      }
    }
  });

  it("status says the same to a program as to a person", async () => {
    const left = fakeIo();
    left.written[`${left.stateDir}/wavesmith.pid`] = serializePid({ supervisorPid: 9, enginePid: null, appPid: 11, port: 3000, startedAt: "sup", engineStartedAt: null, appStartedAt: "app" });
    left.processIdentity = (pid) => (pid === 11 ? { command: "pnpm exec next start", startedAt: "app", executable: "/usr/bin/pnpm" } : null);
    const cases: [string, string, CliIo & { out: string }][] = [
      ["stopped", "Wavesmith is not running.", fakeIo()],
      ["running", "Wavesmith is running.", running("build-1")],
      ["older", "An older Wavesmith is running.", running(null)],
      ["partly", "Only a part of Wavesmith is still running.", left],
      ["updating", "Wavesmith is being updated.", fakeIo({ updateRunning: () => true })],
    ];
    for (const [state, line, io] of cases) {
      await run(["status", "--json"], io);
      expect(JSON.parse(io.out)).toEqual({ state, port: 3000, ...(["running", "older"].includes(state) ? { busy: null } : {}) });
      io.out = "";
      await run(["status"], io);
      expect(io.out.split("\n")[0]).toBe(line);
    }
  });

  it("waits for a lost copy's engine to end before the next one starts, and for how long is said", async () => {
    const slow = (seconds: number) => {
      const made = lostAlive();
      let slept = 0;
      let asked = 0;
      made.io.sleep = (ms) => void (slept += ms);
      made.io.signalOnly = (pid) => {
        asked = slept;
        made.signaled.push([pid, "SIGTERM"]);
        for (const gone of [700, 701, 812]) made.living.delete(gone);
      };
      const listen = made.io.listenAddresses;
      const there = () => slept - asked < seconds * 1000;
      // uv is gone at once, and the program below it still has the port.
      made.io.listenAddresses = (port) => (port === 8001 ? (there() ? ["127.0.0.1"] : []) : listen(port));
      made.io.spawnSupervisor = () => {
        made.io.out += `[started after ${(slept - asked) / 1000}]`;
        return 1;
      };
      return made.io;
    };
    const io = slow(12);
    expect(await run(["start"], io)).toBe(0);
    expect(io.out).toContain("Waiting for the music engine to end, for up to 30 seconds.\n[started after 12]");
    const never = slow(1000);
    expect(await run(["start"], never)).toBe(0);
    expect(never.out).toContain("has not ended yet. If songs can't be made later, type: wavesmith stop, then: wavesmith start\n[started after 30]");
  });

  it("a port on another address is not taken for one on 127.0.0.1", () => {
    const text = "p70119\nf12\nn127.0.0.1:3191\np70355\nf12\nn[::1]:3191\np70375\nf12\nn*:3191\np70376\nf3\nn127.0.0.1:31910\n";
    expect(parseLoopbackPids(text, 3191)).toEqual([70119]);
    expect(parseLoopbackPids("", 3191)).toEqual([]);
  });

  const hasLsof = spawnSync("lsof", ["-v"]).error === undefined;
  /** Real processes, and the real reader of ports. `next` is a stand-in with that name. */
  it.skipIf(!hasLsof)("another program on the same port is never named, also when the folder is reached through a symbolic link", async () => {
    const dir = realTempDir("wavesmith-port-");
    const root = path.join(dir, "Wavesmith");
    const link = path.join(dir, "link");
    fs.mkdirSync(path.join(root, "bin"), { recursive: true });
    fs.symlinkSync(root, link);
    const serve = 'require("node:http").createServer((_q, r) => r.end("x")).listen({ port: Number(process.env.P), host: process.env.H }, function () { console.log(this.address().port); }).on("error", () => { console.log("0"); }); setTimeout(() => process.exit(), 120000).unref();';
    fs.writeFileSync(path.join(root, "bin", "next"), serve);
    fs.writeFileSync(path.join(root, "other.js"), serve);
    const children: { kill(signal?: NodeJS.Signals): boolean }[] = [];
    const open = async (file: string, host: string, port: number) => {
      const child = spawn(process.execPath, [path.join(root, file), "start"], { cwd: root, env: { ...process.env, P: String(port), H: host }, stdio: ["ignore", "pipe", "ignore"] });
      children.push(child);
      return { child, port: Number(await new Promise((resolve) => child.stdout.once("data", resolve))) };
    };
    vi.stubEnv("WAVESMITH_ROOT", link);
    vi.stubEnv("WAVESMITH_STATE_DIR", path.join(dir, "state"));
    try {
      const { child: ours, port } = await open("bin/next", "127.0.0.1", 0);
      const real = realIo();
      const expected = [{ pid: ours.pid, ours: true, elsewhere: false }];
      expect(real.loopbackListeners(port)).toEqual(expected);
      for (const host of ["::1", "0.0.0.0", "::"]) {
        // 0 where the system does not let two programs share the port. Then there is nothing to mix up.
        const other = await open("other.js", host, port);
        expect(real.loopbackListeners(port), host).toEqual(expected);
        const io = lost({ env: { PORT: String(port) }, loopbackListeners: real.loopbackListeners });
        await run(["status"], io);
        expect(io.out, host).toContain(`kill ${ours.pid}\n`);
        other.child.kill();
      }
      // The other program alone, on 127.0.0.1 and in the same folder.
      const alone = await open("other.js", "127.0.0.1", 0);
      expect(real.loopbackListeners(alone.port)).toEqual([{ pid: alone.child.pid, ours: false, elsewhere: false }]);
    } finally {
      vi.unstubAllEnvs();
      for (const child of children) child.kill("SIGKILL");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  /** Real processes in the shape that `wavesmith start` leaves: a start process, and the app below it. */
  it.skipIf(!hasLsof)("never signals another program: on the same port, below another start, and one opened from another folder is left alone", async () => {
    const dir = realTempDir("wavesmith-end-");
    const serve = 'require("node:http").createServer((_q, r) => r.end("x")).listen({ port: Number(process.env.P), host: process.env.H }, function () { console.log(this.address().port); }).on("error", () => { console.log("0"); }); setTimeout(() => process.exit(), 120000).unref();';
    const numbers = path.join(dir, "pids");
    const opener = `const { spawn } = require("node:child_process");
const child = spawn(process.execPath, [require("node:path").join(process.cwd(), "bin/next"), "start"], { detached: true, stdio: ["ignore", "inherit", "ignore"] });
require("node:fs").appendFileSync(${JSON.stringify(numbers)}, child.pid + "\\n");
process.on("SIGTERM", () => { child.kill("SIGTERM"); process.exit(0); });
setTimeout(() => process.exit(), 120000);`;
    const roots = ["Wavesmith", "Other"].map((name) => path.join(dir, name));
    for (const root of roots) {
      for (const [file, text] of [["bin/next", serve], ["other.js", serve], ["cli/main.ts", opener]] as const) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
      }
    }
    const [root = "", elsewhere = ""] = roots;
    const children: ReturnType<typeof spawn>[] = [];
    // The openers write down what they start, so that it is ended also when something below fails or hangs.
    onTestFinished(() => {
      vi.unstubAllEnvs();
      for (const child of children) child.kill("SIGKILL");
      for (const pid of fs.existsSync(numbers) ? fs.readFileSync(numbers, "utf8").trim().split("\n").map(Number) : []) {
        // Another program may have the number of one that the test has ended.
        if (readProcessIdentity(pid)?.command.includes(dir)) process.kill(pid, "SIGKILL");
      }
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const open = async (folder: string, args: string[], host: string, port: number, cwd = folder) => {
      const child = spawn(process.execPath, args.map((arg) => (arg.includes("/") || arg.endsWith(".js") ? path.join(folder, arg) : arg)), {
        cwd, detached: true, env: { ...process.env, P: String(port), H: host }, stdio: ["ignore", "pipe", "ignore"],
      });
      children.push(child);
      return { child, port: Number(await new Promise((resolve) => child.stdout.once("data", resolve))) };
    };
    vi.stubEnv("WAVESMITH_ROOT", root);
    vi.stubEnv("WAVESMITH_STATE_DIR", path.join(dir, "state"));
    const real = realIo();
    const parts = (port: number) =>
      lost({
        env: { PORT: String(port) }, root, processIdentity: real.processIdentity, listenAddresses: real.listenAddresses,
        loopbackListeners: real.loopbackListeners, signalOnly: real.signalOnly, signal: real.signal, sleep: real.sleep,
      });
    const start = await open(root, ["cli/main.ts", "__supervise"], "127.0.0.1", 0);
    const [seen] = real.loopbackListeners(start.port) ?? [];
    expect(seen).toMatchObject({ ours: true, opener: { pid: start.child.pid } });
    const neighbour = await open(root, ["other.js"], "::1", start.port);
    const io = parts(start.port);
    expect(await run(["stop"], io), io.err).toBe(0);
    expect(real.pidAlive(seen!.pid)).toBe(false);
    expect(real.listenAddresses(start.port)).not.toContain("127.0.0.1");
    expect(real.pidAlive(neighbour.child.pid!)).toBe(true);
    // The app of this folder below another tool, whose file has the same name: opened from another folder.
    const foreign = await open(elsewhere, ["cli/main.ts", "start"], "127.0.0.1", 0, root);
    const [app] = real.loopbackListeners(foreign.port) ?? [];
    expect(app).toEqual({ pid: app!.pid, ours: true, elsewhere: false });
    for (const command of ["stop", "start", "update"]) {
      const at = parts(foreign.port);
      expect(await run([command], at), command).toBe(1);
      expect(at.err, command).toContain(`kill ${app!.pid}\n`);
    }
    expect([real.pidAlive(app!.pid), real.pidAlive(foreign.child.pid!)]).toEqual([true, true]);
    // The same shape in another folder, and a program of this folder that is not the app.
    const other = await open(elsewhere, ["cli/main.ts", "__supervise"], "127.0.0.1", 0);
    const plain = await open(root, ["other.js"], "127.0.0.1", 0);
    for (const { child, port } of [other, plain]) {
      await run(["stop"], parts(port));
      expect(real.pidAlive(child.pid!)).toBe(true);
      expect(real.listenAddresses(port)).toContain("127.0.0.1");
    }
  }, 60_000);

  it("an install folder reached through a symbolic link is not another folder", async () => {
    // The app names its folder with the link resolved.
    const more = {
      loopbackListeners: () => null,
      runningApp: async () => app("x", "cd /Volumes/Disk/Wavesmith && ./scripts/install.sh"),
      realPath: (file: string) => file.replace("/Users/ada/Wavesmith", "/Volumes/Disk/Wavesmith"),
    };
    const io = lost(more);
    expect(await run(["stop"], io)).toBe(1);
    expect(io.err).toContain("the record of it is gone");
    const other = lost({ ...more, realPath: (file) => file });
    expect(await run(["stop"], other)).toBe(0);
  });

  it("a copy that is slow to answer is said to be not answering, and not to be not running", async () => {
    const slow = { runningApp: async () => "silent" as const, loopbackListeners: () => null };
    for (const command of ["status", "stop", "start", "open", "update", "uninstall", "doctor"]) {
      const io = lost(slow);
      const code = await run([command], io);
      expect(io.out + io.err, command).toContain("The program on port 3000 is not answering. It may be a Wavesmith that is busy or still starting.");
      expect(io.out + io.err, command).not.toContain("Wavesmith is not running");
      expect(io.out + io.err, command).not.toMatch(/kill/);
      expect([code, io.execs, io.spawned], command).toEqual([command === "status" || command === "doctor" ? 0 : 1, [], 0]);
    }
    // Known to run in another folder: stop is done here, and says what it saw.
    const other = lost({ ...slow, loopbackListeners: () => [listener({ ours: false, elsewhere: true })] });
    expect(await run(["stop"], other)).toBe(0);
    expect(other.out).toContain("No Wavesmith from this folder is running.\nThe program on port 3000 is not answering.");
    // On record: it runs, and the installer still recognises the line.
    const ours = Object.assign(running("build-1"), { runningApp: async () => "silent" as const });
    await run(["status"], ours);
    expect(ours.out).toMatch(/^Wavesmith is running\. It is not answering at the moment\.\n/);
    // Proven by its process: it runs, whatever it answers. By hand, there is nothing to ask it.
    const proven = lost({ runningApp: async () => "silent" });
    await run(["status"], proven);
    expect(proven.out).toMatch(/^Wavesmith is running\. It is not answering at the moment\.\n/);
    const byHand = lost({ runningApp: () => Promise.reject(new Error("asked")), loopbackListeners: () => [listener({ opener: undefined })] });
    await run(["status"], byHand);
    expect(byHand.out).toContain("kill 812");
  });

  it("the real question about a slow program ends in time", async () => {
    const server = http.createServer(() => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const started = Date.now();
    expect(await realIo().runningApp(port)).toBe("silent");
    expect(Date.now() - started).toBeGreaterThanOrEqual(5000); // what a healthy app may need
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    expect(await realIo().runningApp(port)).toBeNull();
  }, 20_000);

  it("doctor calls a copy that was started without the command a note", async () => {
    const io = lost({ loopbackListeners: () => [listener({ opener: undefined })] });
    expect(await run(["doctor"], io)).toBe(0);
    expect(io.out).toContain("NOTE  Running copy\n      A Wavesmith is running on port 3000, and there is no record of it");
    expect(io.out).toContain("normal for a copy that was started another way, for example with pnpm dev");
    expect(io.out).toContain("press Control-C there");
    expect(io.out).not.toContain("older version");
  });

  it("the menu bar app throws no answer of the command away, and waits for none on its main thread", () => {
    // Read, not run: the app can only be tried by hand.
    const swift = fs.readFileSync(path.join(process.cwd(), "macos/WavesmithMenuBar/main.swift"), "utf8");
    for (const command of ["start", "stop", "open"]) expect(swift).toContain(`{ runOrExplain(["${command}"]) }`);
    expect(swift).not.toMatch(/_ = run\(/);
    expect(swift.match(/output\(of: path/g)).toHaveLength(1);
    // The update is a command like the others. Its button says so, and its outcome is shown.
    expect(swift).toContain('run(["update", "--check", "--json"])');
    expect(swift).toContain('run(["update", "--no-open", "--json"])');
    expect(swift).toContain('yes: "Update", no: "Later"');
    // What it shows of an update is what the command says for this menu, and not the lines for Terminal.
    expect(swift).toContain('let menu: String');
    expect(swift).not.toContain("let message");
    expect(swift).toContain('["WAVESMITH_FROM_MENU": "1"]');
    expect(swift).toMatch(/DispatchQueue\.global\([^)]*\)\.async \{\s*let result = Self\.output\(of: path, args\)/);
  });

  it("update does not go on when stop could not end everything", async () => {
    const io = running("build-1");
    io.setupPage = () => "unproven";
    expect(await run(["update"], io)).toBe(1);
    expect(io.execs).toEqual([]);
  });

  it("knows an answer of Wavesmith from another program's", () => {
    expect(readRunningApp({ app: "ok", mockEngine: true, version: "0.1.0" })).toEqual({ build: null, setupCommand: null });
    for (const other of [null, "ok", {}, { app: "ok" }, { status: "ok" }]) expect(readRunningApp(other)).toBeNull();
  });
});

describe("doctor and room for songs", () => {
  const short = { memoryGb: 32, freeGb: 21, forSong: true };
  it("doctor agrees with the warning in the app, and calls it no failure", async () => {
    const io = fakeIo({ shortDisk: () => short });
    expect(await run(["doctor"], io)).toBe(0);
    expect(io.out).toContain("NOTE  Room for making songs\n      The startup disk has 21 GB free, and this computer has 32 GB of memory.");
    expect(io.out).toContain("Keep about 40 GB free.");
    expect(io.out).toContain("Nothing failed. Read the NOTE lines above.");
    const longer = fakeIo({ shortDisk: () => ({ ...short, freeGb: 42, forSong: false }) });
    await run(["doctor"], longer);
    expect(longer.out).toContain("For Make it longer, keep about 45 GB free.");
    // Nothing is made on this computer.
    for (const more of [{ env: { MOCK_ENGINE: "1" } }, { hostedEngine: () => ({ name: "Google Lyria", keyEnv: "GEMINI_API_KEY", hasKey: true }) }]) {
      const other = fakeIo({ shortDisk: () => short, ...more });
      await run(["doctor"], other);
      expect(other.out).not.toContain("Room for making songs");
    }
  });

  it("doctor words the engine by whether Wavesmith is running", () => {
    const probe = { ok: true, version: "v22.24.0" };
    const base = {
      commands: { brew: probe, node: probe, pnpm: probe, uv: probe, ffmpeg: probe, python312: probe, git: probe },
      diskFreeBytes: 1e12, weightsPresent: true, port3000: [], port8001: [], engineHealthy: false,
    };
    const engine = (more: object) => doctorChecks({ ...base, ...more }).find((check) => check.name === "Engine health")!;
    expect(engine({}).detail).toContain("starts together with Wavesmith");
    expect(engine({ appRunning: true })).toMatchObject({ ok: true, note: true });
    expect(engine({ appRunning: true, demo: true }).detail).toContain("Demo mode does not need it");
  });
});

describe("Linux", () => {
  it("knows Node under the names other systems give it, and after an update replaced it", () => {
    const at = (executable: string) =>
      isOurProcess({
        expectedStartedAt: "100:200",
        marker: SUPERVISOR_MARKER,
        actual: { command: "node\0/home/ada/Wavesmith/cli/main.ts\0__supervise", startedAt: "100:200", executable },
      });
    expect(["/usr/bin/node", "/usr/bin/nodejs", "/usr/bin/node-22"].map(at)).toEqual([true, true, true]);
    expect(["/usr/bin/node-gyp", "/usr/bin/nodejsx", "/usr/bin/sleep", ""].map(at)).toEqual([false, false, false, false]);
    expect(parseDeletedExecutable("/usr/bin/node (deleted)")).toBe("/usr/bin/node");
    expect(parseDeletedExecutable("/usr/bin/node")).toBe("");
  });

  it("uninstall removes the installer's own tools and profile lines, and a Mac's uninstall does not look there", async () => {
    const lines = '# Wavesmith\nexport PATH="$HOME/.local/bin:$PATH"\n';
    const uninstallOn = async (platform: string) => {
      const io = fakeIo({ platform });
      io.written[`${io.home}/.bashrc`] = `alias ll=ls\n${lines}`;
      expect(await run(["uninstall"], io)).toBe(0);
      return io;
    };
    const linux = await uninstallOn("linux");
    expect(linux.removed).toContain("/Users/ada/.local/share/wavesmith");
    expect(linux.written["/Users/ada/.bashrc"]).toBe("alias ll=ls\n");
    expect(linux.out).not.toMatch(/menu bar/);
    const mac = await uninstallOn("darwin");
    expect(mac.removed).not.toContain("/Users/ada/.local/share/wavesmith");
    expect(mac.written["/Users/ada/.bashrc"]).toContain("# Wavesmith");
    const verdict = (target: string) => classifyDelete(target, { home: "/Users/ada", root: "/Users/ada/Wavesmith", env: {} }).ok;
    expect(verdict("/Users/ada/.local/share/wavesmith")).toBe(true);
    expect(verdict("/Users/ada/.local/share")).toBe(false);
  });

  it("update says plainly that a copy without .git cannot update itself", async () => {
    const io = fakeIo({ exists: () => false });
    expect(await run(["update"], io)).toBe(1);
    expect(io.err).toContain("no .git folder");
    expect(io.execs).toEqual([]);
  });
});

describe("uninstall and a kept folder", () => {
  /** A real home with Wavesmith, its state folder, its tools and a song. Answers are typed at a terminal. */
  async function uninstallWith(input: { platform: string; data: (home: string) => string; answers?: string[]; setUp?: (home: string) => void }) {
    const home = realTempDir("wavesmith-kept-");
    const root = path.join(home, "Wavesmith");
    const stateDir = path.join(home, input.platform === "darwin" ? "Library/Application Support/Wavesmith" : ".local/state/wavesmith");
    const tools = path.join(home, ".local/share/wavesmith");
    for (const dir of [root, stateDir, path.join(tools, "bin"), path.join(tools, "node-v22.24.0"), path.join(tools, "pnpm-11.29.1")]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(path.join(stateDir, "wavesmith.log"), "log");
    fs.writeFileSync(path.join(stateDir, "root"), root);
    input.setUp?.(home);
    const data = input.data(home);
    fs.mkdirSync(path.join(data, "audio"), { recursive: true });
    const song = path.join(data, "audio", "song.mp3");
    fs.writeFileSync(song, "song");
    fs.writeFileSync(path.join(data, "setup-progress.json"), installerProgress());
    fs.writeFileSync(path.join(root, ".env"), `DATA_DIR=${data}\n`);
    const answers = [...(input.answers ?? ["n\n", "n\n"])];
    const io = fakeIo({ platform: input.platform, home, root, stateDir, isTty: () => true, prompt: () => answers.shift() ?? "" });
    io.readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
    io.remove = (file) => {
      const env = { DATA_DIR: data, WAVESMITH_STATE_DIR: stateDir };
      commitDelete(file, classifyDelete(file, { home, root, env }));
    };
    try {
      const code = await run(["uninstall"], io);
      return {
        code,
        out: io.out,
        err: io.err,
        song: fs.existsSync(song),
        node: fs.existsSync(path.join(tools, "node-v22.24.0")),
        log: fs.existsSync(path.join(stateDir, "wavesmith.log")),
      };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  const tools = (home: string) => path.join(home, ".local/share/wavesmith");
  const macState = (home: string) => path.join(home, "Library/Application Support/Wavesmith");
  const linuxState = (home: string) => path.join(home, ".local/state/wavesmith");

  it.each([
    ["the tools folder itself", "linux", tools],
    ["inside the tools folder", "linux", (home: string) => path.join(tools(home), "data")],
    ["the state folder on Linux", "linux", linuxState],
    ["inside the state folder on Linux", "linux", (home: string) => path.join(linuxState(home), "data")],
    ["the state folder on a Mac", "darwin", macState],
    ["inside the state folder on a Mac", "darwin", (home: string) => path.join(macState(home), "songs")],
  ])("a kept folder that is %s stays, and Wavesmith's own files go", async (_where, platform, data) => {
    const result = await uninstallWith({ platform, data });
    expect(result.code).toBe(0);
    expect(result.song).toBe(true);
    expect(result.log).toBe(false);
    // On a Mac nothing of this is the installer's.
    expect(result.node).toBe(platform === "darwin");
    expect(result.out).toContain("stays, because there is more in it than Wavesmith's own files: ");
  });

  it("a kept folder reached through a link stays, in both directions", async () => {
    const through = await uninstallWith({
      platform: "linux",
      setUp: (home) => fs.symlinkSync(tools(home), path.join(home, "songs-link")),
      data: (home) => path.join(home, "songs-link", "data"),
    });
    expect(through).toMatchObject({ code: 0, song: true, node: false });
    // The songs are elsewhere, but the way to them is a link in the tools folder.
    const link = await uninstallWith({
      platform: "linux",
      setUp: (home) => {
        fs.mkdirSync(path.join(home, "disk"));
        fs.symlinkSync(path.join(home, "disk"), path.join(tools(home), "data"));
      },
      data: (home) => path.join(tools(home), "data"),
    });
    expect(link).toMatchObject({ code: 0, song: true, node: false });
  });

  it("a kept folder inside the engine folder stays, when only the models are to go", async () => {
    const result = await uninstallWith({
      platform: "linux",
      data: (home) => path.join(home, "Wavesmith/engine/ACE-Step-1.5/data"),
      answers: ["n\n", "y\n"],
    });
    expect(result.code).toBe(1);
    expect(result.song).toBe(true);
    expect(result.err).toMatch(/Refusing to delete .*ACE-Step-1\.5\. .*data is in it, and that is kept\./);
  });

  it("without a kept folder in the way, all of it goes", async () => {
    const result = await uninstallWith({ platform: "linux", data: (home) => path.join(home, "Wavesmith-files") });
    expect(result).toMatchObject({ code: 0, song: true, node: false, log: false });
    expect(result.out).not.toContain("own files in it");
  });
});

describe("uninstall and what it does not know", () => {
  it.each(["linux", "darwin"])("the tools folder and the state folder are never removed whole (%s)", async (platform) => {
    const home = realTempDir("wavesmith-unknown-");
    const root = path.join(home, "Wavesmith");
    const stateDir = path.join(home, platform === "darwin" ? "Library/Application Support/Wavesmith" : ".local/state/wavesmith");
    const tools = path.join(home, ".local/share/wavesmith");
    const put = (file: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "x");
    };
    const unknown = [path.join(stateDir, "songs/a.mp3"), path.join(tools, "data/audio/b.mp3"), path.join(tools, "bin/mine")];
    const own = [path.join(stateDir, "wavesmith.log"), path.join(stateDir, "setup-progress.json")];
    const ownTools = [path.join(tools, "node-v22.24.0/bin/node"), path.join(tools, "uv/uv"), path.join(tools, "bin/node")];
    for (const file of [...unknown, ...own, ...ownTools, path.join(root, ".env")]) put(file);
    fs.rmSync(path.join(tools, "bin/node"));
    fs.symlinkSync(path.join(tools, "node-v22.24.0/bin/node"), path.join(tools, "bin/node"));
    const io = fakeIo({ platform, home, root, stateDir });
    // The command does not know where the songs are: nothing in .env names that folder.
    io.remove = (file) => commitDelete(file, classifyDelete(file, { home, root, env: {} }));
    try {
      expect(await run(["uninstall"], io)).toBe(0);
      for (const file of unknown) expect(fs.existsSync(file), file).toBe(true);
      for (const file of own) expect(fs.existsSync(file), file).toBe(false);
      for (const file of ownTools) expect(fs.existsSync(file), file).toBe(platform === "darwin");
      expect(io.out).toContain(`${stateDir} stays, because there is more in it than Wavesmith's own files: songs\n`);
      if (platform === "linux") {
        expect(io.out).toContain(`${tools}/bin stays, because there is more in it than Wavesmith's own files: mine\n`);
        expect(io.out).toContain(`${tools} stays, because there is more in it than Wavesmith's own files: bin, data\n`);
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("nothing of it is left when there is nothing else, so it is never removed whole without a look", async () => {
    const home = realTempDir("wavesmith-only-own-");
    const stateDir = path.join(home, ".local/state/wavesmith");
    const tools = path.join(home, ".local/share/wavesmith");
    fs.mkdirSync(path.join(tools, "bin"), { recursive: true });
    fs.mkdirSync(path.join(stateDir, "start.lock"), { recursive: true });
    fs.symlinkSync("/nowhere", path.join(tools, "bin/pnpm"));
    const io = fakeIo({ platform: "linux", home, root: path.join(home, "Wavesmith"), stateDir });
    io.remove = (file) => commitDelete(file, classifyDelete(file, { home, root: io.root, env: {} }));
    expect(await run(["uninstall"], io)).toBe(0);
    expect(fs.existsSync(tools) || fs.existsSync(stateDir)).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe("the settings files", () => {
  /** The files, in the environment, and what DATA_DIR is then. `refused`: a shell would read it differently. */
  const table: { name: string; files: Record<string, string>; env?: Record<string, string>; refused?: boolean }[] = [
    { name: "plain", files: { ".env": "DATA_DIR=/a/b\n" } },
    { name: "export line", files: { ".env": "export DATA_DIR=/a/b\n" } },
    { name: "export line with more spaces and quotes", files: { ".env": "  export   DATA_DIR = '/a/b c'  \n" } },
    { name: "spaces around =", files: { ".env": "DATA_DIR = /a/b  \n" } },
    { name: "a colon", files: { ".env": "DATA_DIR: /a/b\n" } },
    { name: "a comment behind it", files: { ".env": "DATA_DIR=/a/b # songs\n" } },
    { name: "a # without a space", files: { ".env": "DATA_DIR=/a/b#c\n" } },
    { name: "a # in quotes", files: { ".env": 'DATA_DIR="/a/b #c" # songs\n' } },
    { name: "commented out", files: { ".env": "#DATA_DIR=/a/b\n# export DATA_DIR=/a/c\n" } },
    { name: "the last line wins", files: { ".env": "DATA_DIR=/a/b\nexport DATA_DIR=/a/c\n" } },
    { name: "an empty last line", files: { ".env": "DATA_DIR=/a/b\nDATA_DIR=\n" } },
    { name: "backticks", files: { ".env": "DATA_DIR=`/a/b c`\n" } },
    { name: "one quote", files: { ".env": "DATA_DIR='/a/b\nPORT=3000\n" } },
    { name: "a quote in the name", files: { ".env": "DATA_DIR=\"/a/it's\"\n" } },
    { name: "Windows lines", files: { ".env": "PORT=3000\r\nDATA_DIR=/a/b\r\n" } },
    { name: "no line end", files: { ".env": "DATA_DIR=/a/b" } },
    { name: "relative", files: { ".env": "DATA_DIR=./library\n" } },
    { name: "$HOME", files: { ".env": "export DATA_DIR=$HOME/songs\n" } },
    { name: "${HOME} in single quotes", files: { ".env": "DATA_DIR='${HOME}/songs'\n" } },
    { name: "a name from the same file", files: { ".env": "MUSIC=/a/music\nDATA_DIR=${MUSIC}/songs\n" } },
    { name: "a name that is set later", files: { ".env": "DATA_DIR=${MUSIC}/songs\nMUSIC=/a/music\n" } },
    { name: "a name with another choice", files: { ".env": "DATA_DIR=${NOT_SET:-/a/other}/songs\n" } },
    { name: "a name that is not set", files: { ".env": "DATA_DIR=/a$NOT_SET/b\n" } },
    { name: "a name that stands for itself", files: { ".env": "PORT=3000\nDATA_DIR=$DATA_DIR/x\n" } },
    { name: ".env.local wins", files: { ".env": "DATA_DIR=/a/b\n", ".env.local": "export DATA_DIR=/a/local\n" } },
    { name: ".env.production is read", files: { ".env": "DATA_DIR=/a/b\n", ".env.production": "DATA_DIR=/a/p\n", ".env.development": "DATA_DIR=/a/d\n" } },
    { name: ".env.production.local wins", files: { ".env.local": "DATA_DIR=/a/l\n", ".env.production.local": "DATA_DIR=/a/pl\n" } },
    { name: "a name from a file that wins", files: { ".env": "DATA_DIR=$MUSIC/songs\nMUSIC=/a/env\n", ".env.local": "MUSIC=/a/local\n" } },
    { name: "the environment wins", files: { ".env": "DATA_DIR=/a/b\n" }, env: { DATA_DIR: "/a/env" } },
    { name: "an empty environment wins too, so it is the usual folder", files: { ".env": "DATA_DIR=/a/b\n" }, env: { DATA_DIR: "" } },
    { name: "no file", files: {} },
    { name: "a tilde", files: { ".env": "DATA_DIR=~/songs\n" }, refused: true },
    { name: "a tilde in quotes", files: { ".env": 'export DATA_DIR="~/songs"\n' }, refused: true },
    { name: "a $ in the name", files: { ".env": "DATA_DIR=/a/b\\$c\n" }, refused: true },
  ];

  it("an export line, and every other one, is read the same by the app, the command and the scripts", () => {
    const dir = realTempDir("wavesmith-env-");
    const repo = process.cwd();
    const next = `
      const { createRequire } = require("node:module");
      const { loadEnvConfig } = createRequire(require.resolve("next/package.json"))("@next/env");
      const quiet = { info() {}, error() {} };
      loadEnvConfig(process.argv[1], false, quiet, true);
      process.stdout.write(JSON.stringify(process.env.DATA_DIR || ""));`;
    try {
      table.forEach((row, index) => {
        const folder = path.join(dir, String(index));
        fs.mkdirSync(folder);
        fs.symlinkSync(path.join(repo, "cli"), path.join(folder, "cli"));
        for (const [name, text] of Object.entries(row.files)) fs.writeFileSync(path.join(folder, name), text);
        const base = { PATH: process.env.PATH ?? "", HOME: "/home/ada b", ...row.env };
        const env = base as unknown as NodeJS.ProcessEnv;
        const app = JSON.parse(spawnSync(process.execPath, ["-e", next, folder], { cwd: repo, encoding: "utf8", env }).stdout) as string;
        const files = readEnvFiles(folder, (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null));
        const command = loadEnv(files, base);
        expect(command.DATA_DIR ?? "", row.name).toBe(app);
        const wanted = path.resolve(folder, app || "data");
        expect(resolveConfiguredDir(folder, files, "DATA_DIR", "data", base), row.name).toBe(wanted);
        expect(folderProblem(command) !== null, row.name).toBe(row.refused ?? false);
        const script = `source ${repo}/scripts/use-node.sh; wavesmith_env "$1" production || exit 2; printf '%s' "\${DATA_DIR:-}"`;
        const shell = spawnSync("bash", ["-euo", "pipefail", "-c", script, "-", folder], { encoding: "utf8", env });
        expect(shell.status, row.name).toBe(row.refused ? 2 : 0);
        if (row.refused) expect(shell.stderr, row.name).toContain("Fix: write the whole path");
        else expect(shell.stdout, row.name).toBe(app);
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("with an export line, uninstall keeps the songs it names", async () => {
    const io = fakeIo({ platform: "linux", stateDir: "/Users/ada/.local/state/wavesmith" });
    io.written["/Users/ada/Wavesmith/.env"] = "export DATA_DIR=/Users/ada/.local/share/wavesmith/data\n";
    io.written["/Users/ada/.local/share/wavesmith/data"] = "";
    expect(await run(["uninstall"], io)).toBe(0);
    expect(io.removed).not.toContain("/Users/ada/.local/share/wavesmith/data");
    expect(io.out).toMatch(/These stay too:\n {2}Your songs and the library: \/Users\/ada\/\.local\/share\/wavesmith\/data \(/);
  });

  it("a folder with two meanings stops start and uninstall, and doctor says so", async () => {
    const io = fakeIo();
    io.written["/Users/ada/Wavesmith/.env"] = "DATA_DIR=~/songs\n";
    for (const command of ["start", "uninstall", "doctor"]) expect(await run([command], io), command).toBe(1);
    expect(io.err.match(/Fix: write the whole path, from the first \/, for DATA_DIR/g)).toHaveLength(2);
    expect(io.out).toContain("FAIL  Folders in .env");
    expect(io.removed).toEqual([]);
    expect(io.spawned).toBe(0);
  });
});

describe("one rule for the app and the command", () => {
  const before = { dir: appEnv.ENGINE_DIR };
  let folder = "";
  afterEach(() => {
    vi.restoreAllMocks();
    appEnv.ENGINE_DIR = before.dir;
    if (folder) fs.rmSync(folder, { recursive: true, force: true });
    folder = "";
  });

  const minute = 60_000;
  const file = (body: object) => JSON.stringify({ phase: "weights", percent: 40, message: "Downloading", ...body });
  /** A process that is there: this one. */
  const own = { pid: process.pid, startedAt: readProcessIdentity(process.pid)!.startedAt };
  /** Text of the file (null: there is none), how long ago it was written, how long the computer is on, and the answer. */
  const setups: [string, string | null, number, number, boolean][] = [
    ["no file", null, 0, 9999, false],
    ["running", file({ running: true }), minute, 9999, true],
    ["running, with a percent that can't be shown", file({ running: true, percent: 500 }), minute, 9999, true],
    ["running, written a little under the limit ago", file({ running: true }), STALE_AFTER_MS - minute, 999_999, true],
    ["running, written longer ago than the limit", file({ running: true }), STALE_AFTER_MS + minute, 999_999, false],
    ["running, written far ahead of the clock", file({ running: true }), -(STALE_AFTER_MS + minute), 999_999, false],
    ["running, written before the computer started", file({ running: true }), 10 * minute, 120, false],
    ["running, and its process is there, however long ago it was written", file({ running: true, process: own }), STALE_AFTER_MS + minute, 999_999, true],
    ["running, and its process is gone", file({ running: true, process: { ...own, pid: 999_999_999 } }), minute, 9999, false],
    ["running, and its number belongs to another process", file({ running: true, process: { ...own, startedAt: "before" } }), minute, 9999, false],
    ["finished", file({ running: false, phase: "done" }), minute, 9999, false],
    ["failed", file({ running: false, phase: "failed" }), minute, 9999, false],
    ["running is a word", file({ running: "true" }), minute, 9999, false],
    ["cut short", '{"running":true,', minute, 9999, false],
    ["null", "null", minute, 9999, false],
  ];
  it.each(setups)("one rule for setup that is running: %s", async (_name, text, ago, uptime, running) => {
    folder = realTempDir("wavesmith-rule-");
    vi.spyOn(os, "uptime").mockReturnValue(uptime);
    if (text !== null) {
      const progress = path.join(folder, "setup-progress.json");
      fs.writeFileSync(progress, text);
      fs.utimesSync(progress, new Date(), new Date(Date.now() - ago));
    }
    expect(readSetupStatus(folder).running).toBe(running);
    // The command says it when the setup page is still open.
    const io = fakeIo({ env: { PORT: "3000", DATA_DIR: folder }, listenAddresses: () => ["127.0.0.1"], setupPage: () => "open" });
    io.readText = (name) => (fs.existsSync(name) ? fs.readFileSync(name, "utf8") : null);
    io.processIdentity = readProcessIdentity;
    io.modifiedAt = (name) => fs.statSync(name, { throwIfNoEntry: false })?.mtimeMs ?? null;
    expect(await run(["start"], io)).toBe(1);
    expect(io.err.includes("Wavesmith is being set up")).toBe(running);
    expect(io.err.includes("setup that did not finish")).toBe(!running);
  });

  const engines: [string, string[], boolean][] = [
    ["nothing there", [], false],
    ["only its source", ["pyproject.toml"], false],
    ["an environment cut short", [".venv/pyvenv.cfg", ".venv/bin/python"], false],
    ["its program", [".venv/bin/acestep-api"], true],
  ];
  it.each(engines)("one rule for the engine that is installed: %s", async (_name, files, installed) => {
    folder = realTempDir("wavesmith-rule-");
    for (const name of files) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), "");
    }
    appEnv.ENGINE_DIR = folder;
    expect(engineInstalled()).toBe(installed);
    const io = fakeIo({ env: { PORT: "3000", ENGINE_DIR: folder }, exists: (name) => fs.existsSync(name) });
    await run(["doctor"], io);
    expect(io.out).toContain(`${installed ? "OK  " : "FAIL"}  Engine program`);
  });
});

describe("what uninstall says", () => {
  /** A real home with an installed Wavesmith, 3 MB of songs and 2 MB of models. */
  async function uninstall(answers: string[], { platform = "darwin", outside = false } = {}) {
    const home = realTempDir("wavesmith-says-");
    const root = path.join(home, "Wavesmith");
    const mac = platform === "darwin";
    const stateDir = path.join(home, mac ? "Library/Application Support/Wavesmith" : ".local/state/wavesmith");
    const songs = path.join(home, outside ? "Wavesmith-songs" : "Wavesmith/data");
    const put = (file: string, mb = 0) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.alloc(mb * 1_000_000, 1));
    };
    put(path.join(root, "scripts/wavesmith"));
    put(path.join(songs, "audio/a.mp3"), 3);
    fs.writeFileSync(path.join(songs, "setup-progress.json"), installerProgress());
    put(path.join(root, "engine/ACE-Step-1.5/checkpoints/m"), 2);
    fs.writeFileSync(path.join(root, ".env"), outside ? `DATA_DIR=${songs}\n` : "PORT=3000\n");
    put(path.join(stateDir, "wavesmith.log"));
    put(path.join(home, ".local/share/uv/tools/demucs/bin/demucs"));
    fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
    fs.symlinkSync(path.join(root, "scripts/wavesmith"), path.join(home, ".local/bin/wavesmith"));
    if (mac) put(path.join(home, "Applications/Wavesmith.app/Contents/x"));
    else put(path.join(home, ".local/share/wavesmith/node-v22.24.0/bin/node"));
    fs.writeFileSync(path.join(home, ".zprofile"), '# Wavesmith\nexport PATH="$HOME/.local/bin:$PATH"\n');
    const asked: string[] = [];
    const real = realIo();
    const io = fakeIo({ platform, home, root, stateDir, isTty: () => true, folderBytes: real.folderBytes, exists: (file) => fs.existsSync(file) });
    io.prompt = (question) => {
      asked.push(question);
      return answers.shift() ?? null;
    };
    io.readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
    io.remove = (file) => commitDelete(file, classifyDelete(file, { home, root, env: { DATA_DIR: songs } }));
    try {
      const code = await run(["uninstall"], io);
      return { code, out: io.out.replaceAll(home, "HOME"), asked: asked.map((text) => text.replaceAll(home, "HOME")) };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  it("the songs question gives the size, like the models question", async () => {
    const { asked } = await uninstall(["n\n", "n\n"]);
    expect(asked).toEqual([
      "Delete your songs in HOME/Wavesmith/data (3 MB)? [y/N] ",
      "Delete the music engine and its models in HOME/Wavesmith/engine/ACE-Step-1.5 (2 MB)? [y/N] ",
    ]);
    expect([null, 0, 4_000_000, 1.44e9, 9.96e9, 16.3e9].map(sizeText)).toEqual(["size not known", "less than 1 MB", "4 MB", "1.4 GB", "10 GB", "16 GB"]);
  });

  it("says what it removed and what stays, on a Mac, after no", async () => {
    const { code, out } = await uninstall(["n\n", "n\n"]);
    expect(code).toBe(0);
    expect(out).not.toContain("Deleting");
    expect(out).toContain(`Removed:
  The wavesmith command: HOME/.local/bin/wavesmith
  The menu bar app: HOME/Applications/Wavesmith.app
  Its log and its notes on running programs: HOME/Library/Application Support/Wavesmith
  The two lines for the wavesmith command: HOME/.zprofile
The Wavesmith folder stays: HOME/Wavesmith (5 MB), with the app, your settings (.env), your songs and the library, and the music engine and its models
These stay too:
  demucs, in HOME/.local/share/uv/tools: setup installed it, unless you had it before
`);
    expect(out).toContain("This line removes the Wavesmith folder and demucs for good. YOUR SONGS GO TOO. Everything else named above stays:\n\n  rm -rf ~/Wavesmith; uv tool uninstall demucs\n");
  });

  it("says what it removed and what stays, after yes, and what it is deleting", async () => {
    const { out } = await uninstall(["y\n", "y\n"]);
    expect(out).toContain("Deleting your songs in HOME/Wavesmith/data. ");
    expect(out).toContain("Deleting the music engine and its models in HOME/Wavesmith/engine/ACE-Step-1.5. ");
    expect(out).toContain("  Your songs, the library and the keys saved in Settings: HOME/Wavesmith/data\n  The music engine and its models: HOME/Wavesmith/engine/ACE-Step-1.5\n");
    expect(out).toContain("The Wavesmith folder stays: HOME/Wavesmith (less than 1 MB), with the app and your settings (.env)\n");
    expect(out).toContain("This line removes the Wavesmith folder and demucs for good. Everything else named above stays:");
    expect(out).not.toContain("YOUR SONGS");
  });

  it("says what it removed and what stays, on Linux, with songs in another folder", async () => {
    const { out } = await uninstall(["n\n", "n\n"], { platform: "linux", outside: true });
    expect(out).toContain("  The Node, pnpm and uv that the installer downloaded: HOME/.local/share/wavesmith\n");
    expect(out).toContain("These stay too:\n  Your songs and the library: HOME/Wavesmith-songs (3 MB)\n");
    expect(out).toContain("This line removes the Wavesmith folder, your songs and the library, and demucs for good. YOUR SONGS GO TOO. Everything else named above stays:\n\n  rm -rf ~/Wavesmith ~/Wavesmith-songs ~/.local/share/uv/tools/demucs ~/.local/bin/demucs\n");
    expect(out).not.toMatch(/Homebrew|menu bar/);
  });

  it("never puts a folder in that line that uninstall itself would refuse", () => {
    const facts = { platform: "darwin", home: "/Users/ada", root: "/Users/ada/Wavesmith", dataDir: "/Users/ada/Music", engineDir: "/none", caches: [], removed: [], exists: (file: string) => file === "/Users/ada/Music", bytes: () => null };
    const text = uninstallReport({ ...facts, mayDelete: (target) => target === facts.root });
    expect(text).toContain("\n  rm -rf ~/Wavesmith\n");
    expect(text).not.toContain("YOUR SONGS");
    expect(text).toContain("/Users/ada/Music is not in that line, because it may hold other things of yours.");
  });
});

describe("downloads of other programs at uninstall", () => {
  const report = (platform: string, env: Record<string, string>, there: string[], root = "/Users/ada/Wavesmith") => {
    const home = "/Users/ada";
    return uninstallReport({
      platform, home, root, dataDir: "/none", engineDir: "/none", removed: [],
      caches: cacheFolders({ platform, home, root, env }),
      exists: (file) => there.includes(file),
      bytes: () => 1.3e9,
      mayDelete: () => true,
    });
  };

  it("pnpm's store stays and is named with its size, on a Mac and on Linux", () => {
    const mac = report("darwin", {}, ["/Users/ada/Library/pnpm/store", "/Users/ada/.cache/uv"]);
    expect(mac).toContain("  Packages that pnpm downloaded: /Users/ada/Library/pnpm/store (1.3 GB). Other projects may use them\n");
    expect(mac).toContain("  Packages that uv downloaded: /Users/ada/.cache/uv (1.3 GB). Other projects may use them\n");
    expect(mac).not.toMatch(/whisper|torch/); // not there
    expect(mac.split("for good")[1]).not.toContain("pnpm");
    expect(report("linux", {}, ["/Users/ada/.local/share/pnpm/store"])).toContain("/Users/ada/.local/share/pnpm/store (1.3 GB)");
  });

  it("pnpm's store stays and is named on another disk, and where a setting puts it", () => {
    expect(report("darwin", {}, ["/Volumes/Disk/.pnpm-store"], "/Volumes/Disk/apps/Wavesmith")).toContain("/Volumes/Disk/.pnpm-store (1.3 GB)");
    expect(report("darwin", { PNPM_HOME: "/x/pnpm", UV_CACHE_DIR: "/x/uv" }, ["/x/pnpm/store", "/x/uv"])).toMatch(/\/x\/pnpm\/store[\s\S]*\/x\/uv/);
  });
});

describe("the questions of uninstall", () => {
  /** Runs the real question in a real terminal. The answer comes after a pause. */
  function ask(answer: string, seconds: number): { answer: string | null; ms: number; tty: boolean } {
    const dir = realTempDir("wavesmith-ask-");
    const file = path.join(dir, "ask.ts");
    fs.writeFileSync(
      file,
      `import { realIo } from ${JSON.stringify(path.join(process.cwd(), "cli/real-io.ts"))};
import fs from "node:fs";
const io = realIo();
const tty = io.isTty();
const from = Date.now();
const answer = io.prompt("Delete? [y/N] ");
fs.writeFileSync(process.argv[2] as string, JSON.stringify({ answer, tty, ms: Date.now() - from }));
`,
    );
    const out = path.join(dir, "out.json");
    const command = `'${process.execPath}' --experimental-strip-types '${file}' '${out}'`;
    const inTerminal = process.platform === "darwin" ? `script -q /dev/null ${command}` : `script -qec "${command}" /dev/null`;
    try {
      spawnSync("sh", ["-c", `(sleep ${seconds}; printf '${answer}'; sleep 1) | ${inTerminal}`], {
        env: { ...process.env, HOME: dir, WAVESMITH_STATE_DIR: path.join(dir, "state") },
        timeout: 20_000,
      });
      return JSON.parse(fs.readFileSync(out, "utf8")) as { answer: string | null; ms: number; tty: boolean };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it.each(["y", "n"])("waits for an answer in a real terminal: %s", (key) => {
    const heard = ask(`${key}\\n`, 3);
    expect(heard.tty).toBe(true);
    expect(heard.answer?.trim()).toBe(key);
    expect(heard.ms).toBeGreaterThan(1_000);
  }, 30_000);

  it("waits for an answer, and removes nothing when none comes", async () => {
    for (const answers of [[null], ["y\n", null]]) {
      const left = [...answers];
      const io = fakeIo({ isTty: () => true, prompt: () => left.shift() ?? null });
      expect(await run(["uninstall"], io)).toBe(1);
      expect(io.err).toContain("There was no answer, so nothing was removed.");
      expect(io.removed.filter((file) => !file.endsWith("wavesmith.pid"))).toEqual([]);
    }
    const piped = fakeIo();
    expect(await run(["uninstall"], piped)).toBe(0);
    expect(piped.out).toContain("There is no terminal to ask in, so your songs and the downloaded models are kept.");
  });
});

describe("a song library built for another Node", () => {
  it("built for another Node: start does not say ready, and doctor names the fix", async () => {
    const io = fakeIo({ libraryLoads: () => false });
    expect(await run(["start"], io)).toBe(1);
    expect(io.spawned).toBe(0);
    expect(io.out).not.toContain("ready");
    expect(io.err).toContain("Fix: cd ~/Wavesmith && ./scripts/install.sh\n");
    expect(await run(["doctor"], io)).toBe(1);
    expect(io.out).toContain("FAIL  Song library");
  });

  it("built for another Node: update builds it again, or stops with the fix", async () => {
    let loads = false;
    const io = fakeIo({ libraryLoads: () => loads });
    const exec = io.exec;
    io.exec = (command, args) => {
      if (args[0] === "rebuild") loads = true;
      return exec(command, args);
    };
    expect(await run(["update"], io)).toBe(0);
    expect(io.execs.filter((step) => step.includes("rebuild"))).toEqual([["pnpm", "rebuild", "better-sqlite3"]]);
    const broken = fakeIo({ libraryLoads: () => false });
    expect(await run(["update"], broken)).toBe(1);
    expect(broken.err).toContain("Fix: ");
    expect(broken.execs.at(-1)).toEqual(["pnpm", "rebuild", "better-sqlite3"]);
  });
});

describe("a corrected clock on Linux", () => {
  const boot = "0f7c1c52-6d5e-4a7b-9f0e-1b2c3d4e5f60";
  const program = { command: "node\0/w/cli/main.ts\0__supervise", executable: "/usr/bin/node" };
  const copy = (startedAt: string, actual: Partial<ProcessIdentity>) => {
    const io = fakeIo({ platform: "linux" });
    const file = `${io.stateDir}/wavesmith.pid`;
    io.written[file] = serializePid({ supervisorPid: 9, enginePid: null, appPid: null, port: 3000, startedAt, engineStartedAt: null, appStartedAt: null });
    let living = true;
    io.processIdentity = (pid) => (pid === 9 && living ? { ...program, startedAt: `${boot}:4242`, localStartedAt: "1700000001:4242", ...actual } : null);
    io.pidAlive = () => living;
    const signaled: number[] = [];
    io.signal = (pid) => {
      signaled.push(pid);
      living = false;
    };
    return { io, file, signaled };
  };

  it("a moved boot time does not hide a running copy", async () => {
    const now = copy(`${boot}:4242`, { localStartedAt: "1700000999:4242" });
    expect(await run(["stop"], now.io)).toBe(0);
    expect(now.signaled).toEqual([9]);
    const older = copy("1700000001:4242", {});
    expect(await run(["stop"], older.io)).toBe(0);
    expect(older.signaled).toEqual([9]);
  });

  it("a moved boot time under an older record keeps the record, and says what to do", async () => {
    for (const command of ["status", "stop", "start", "open", "update", "uninstall"]) {
      const { io, file, signaled } = copy("1700000000:4242", {});
      expect(await run([command], io), command).toBe(command === "status" ? 0 : 1);
      expect(io.out + io.err, command).toContain("Fix: if you know that it is Wavesmith, end it: kill 9\n");
      expect(io.out + io.err, command).not.toContain("time zone");
      expect(signaled, command).toEqual([]);
      expect(io.written[file], command).toBeDefined();
      expect(io.spawned, command).toBe(0);
    }
  });

  it("keeps the record when only a part of the copy could be stopped", async () => {
    const { io, file, signaled } = copy(`${boot}:4242`, {});
    const record = { supervisorPid: 9, enginePid: null, appPid: 11, port: 3000, startedAt: `${boot}:4242`, engineStartedAt: null, appStartedAt: `${boot}:4250` };
    io.written[file] = serializePid(record);
    const supervisor = io.processIdentity;
    io.processIdentity = (pid) =>
      pid === 11 ? { command: "next\0start", startedAt: `${boot}:4250`, executable: "/usr/bin/qemu-x86_64" } : supervisor(pid);
    expect(await run(["stop"], io)).toBe(1);
    expect(signaled).toEqual([9]);
    expect(io.err).toContain("end it: kill 11\n");
    expect(parsePid(io.written[file] ?? "")).toEqual(record);
  });

  it("a boot time says nothing about a different process", async () => {
    const strangers: [string, Partial<ProcessIdentity>][] = [
      ["1700000000:4243", {}], // Started at another moment.
      [`${boot}:4243`, {}],
      ["11111111-6d5e-4a7b-9f0e-1b2c3d4e5f60:4242", {}], // Before a restart of the computer.
      ["1700000000:4242", { command: "sleep\x0060", executable: "/usr/bin/sleep" }],
    ];
    for (const [startedAt, actual] of strangers) {
      const { io, signaled } = copy(startedAt, actual);
      expect(await run(["stop"], io), startedAt).toBe(0);
      expect(io.out, startedAt).toContain("Wavesmith is not running.");
      expect(signaled, startedAt).toEqual([]);
    }
  });

  it("keeps the record of a copy whose program has another name, as under an emulator", async () => {
    const { io, file, signaled } = copy(`${boot}:4242`, { executable: "/usr/bin/qemu-x86_64" });
    expect(await run(["stop"], io)).toBe(1);
    expect(signaled).toEqual([]);
    expect(io.written[file]).toBeDefined();
    const actual = { ...program, startedAt: `${boot}:4242`, executable: "" };
    expect(isUnprovenLinuxStart({ expectedStartedAt: `${boot}:4242`, marker: SUPERVISOR_MARKER, actual })).toBe(true);
    expect(isOurProcess({ expectedStartedAt: `${boot}:4242`, marker: SUPERVISOR_MARKER, actual })).toBe(false);
  });
});

describe("the engine's environment", () => {
  it("sets the Mac's planning backend only on a Mac", () => {
    expect(engineEnvironment({}, "darwin").ACESTEP_LM_BACKEND).toBe("mlx");
    expect(engineEnvironment({}, "linux")).not.toHaveProperty("ACESTEP_LM_BACKEND");
    expect(engineEnvironment({ ACESTEP_LM_BACKEND: "pt", VIRTUAL_ENV: "/x" }, "linux")).toEqual({
      ACESTEP_LM_BACKEND: "pt",
      ACESTEP_LM_MODEL_PATH: "acestep-5Hz-lm-1.7B",
      TOKENIZERS_PARALLELISM: "false",
    });
  });
});

describe("commands that only read", () => {
  it.each([["help"], ["status"], ["doctor"], ["logs"]])("only read, and create no folder: %s", (command) => {
    const home = realTempDir("wavesmith-reads-");
    try {
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PORT: "39917" };
      delete env.WAVESMITH_STATE_DIR;
      delete env.XDG_STATE_HOME;
      const ran = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "cli/main.ts", command], {
        env,
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(ran.stdout.length, ran.stderr).toBeGreaterThan(0);
      // doctor asks pnpm and other programs for their version, and those may keep files of their own.
      const ours = fs.readdirSync(home, { recursive: true }).filter((name) => /wavesmith/i.test(String(name)));
      expect(command === "doctor" ? ours : fs.readdirSync(home)).toEqual([]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 90_000);
});

describe("uninstall leftovers", () => {
  /** launchctl in a Mac where the login item is there and cannot be ended. `print`: its answer about the service. */
  function stuckLoginItem(print: number) {
    const io = fakeIo();
    io.written["/Users/ada/Library/LaunchAgents/com.wavesmith.login.plist"] = "<plist/>";
    io.exec = (command, args) => {
      io.execs.push([command, ...args]);
      return { code: args[0] === "print" ? print : 5 };
    };
    return io;
  }

  it.each(["uninstall", "login off"])("a login item that macOS keeps is said plainly: %s", async (command) => {
    const io = stuckLoginItem(0);
    expect(await run(command.split(" "), io)).toBe(1);
    expect(io.err).toContain("macOS did not end the login item.");
    expect(io.out).not.toMatch(/is removed from the menu bar|Launch at login is off/);
    expect(io.removed).toContain("/Users/ada/Library/LaunchAgents/com.wavesmith.login.plist");
  });

  it("a login item that was not registered is no problem", async () => {
    const io = stuckLoginItem(113);
    expect(await run(["uninstall"], io)).toBe(0);
    expect(io.err).toBe("");
  });

  it("boots out the login item even when launchctl fails", async () => {
    const io = fakeIo();
    io.exec = (command, args) => {
      io.execs.push([command, ...args]);
      return { code: command === "launchctl" ? 1 : 0 };
    };
    expect(await run(["uninstall"], io)).toBe(0);
    expect(io.execs.some((row) => row[0] === "launchctl" && row[1] === "bootout")).toBe(true);
  });

  it("does not pass on launchctl's advice to try as root, and still shows what other programs say", () => {
    const dir = realTempDir("wavesmith-bootout-");
    try {
      fs.writeFileSync(path.join(dir, "launchctl"), '#!/bin/sh\necho "$1 failed: try as root" >&2\nexit 5\n', { mode: 0o755 });
      const file = path.join(dir, "bootout.ts");
      fs.writeFileSync(
        file,
        `import { realIo } from ${JSON.stringify(path.join(process.cwd(), "cli/real-io.ts"))};
const io = realIo();
console.log(io.exec("launchctl", ["bootout", "gui/0", "/nothing"]).code, io.exec("launchctl", ["bootstrap", "gui/0", "/nothing"]).code);
`,
      );
      const ran = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", file], {
        env: { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}`, WAVESMITH_STATE_DIR: path.join(dir, "state") },
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(ran.stdout.trim()).toBe("5 5");
      expect(ran.stderr.trim()).toBe("bootstrap failed: try as root");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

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

  it("a start is ready when the page answers, not when the port opens", async () => {
    // Right after the port opens, the app refuses every request for about a second.
    const dir = realTempDir("wavesmith-state-");
    const previous = process.env.WAVESMITH_STATE_DIR;
    process.env.WAVESMITH_STATE_DIR = dir;
    let asked = 0;
    const server = http.createServer((_, res) => {
      asked += 1;
      res.writeHead(asked < 3 ? 403 : 200).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    try {
      expect(await realIo().waitUntilAnswering(port, 10_000, process.pid)).toBe(true);
      expect(asked).toBe(3);
      asked = -1000;
      expect(await realIo().waitUntilAnswering(port, 600, process.pid)).toBe(false);
      // Nothing is waited for once the process is gone. No process has this number.
      const began = Date.now();
      expect(await realIo().waitUntilAnswering(port, 10_000, 2 ** 30)).toBe(false);
      expect(Date.now() - began).toBeLessThan(5000);
    } finally {
      if (previous === undefined) delete process.env.WAVESMITH_STATE_DIR;
      else process.env.WAVESMITH_STATE_DIR = previous;
      await new Promise((resolve) => server.close(resolve));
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
      list: () => [],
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
      expect(shown.removeEmpty).toContain(path.join(realState, "wavesmith"));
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
