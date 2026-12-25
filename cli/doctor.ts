/**
 * cli/doctor.ts — plain checks and a plain fix for each failure.
 * On Linux there is no Homebrew: the installer brings Node, pnpm and uv itself.
 * Probes are injected so tests do not need Homebrew, a GPU, or a live port.
 */

import type { GrokDoctorProbe } from "./grok-build.ts";
import type { ShortDisk } from "./memory-room.ts";
import type { HostedChoice } from "./music-engine.ts";
import { assessPort } from "./ports.ts";
import { DISK_ROOM_GB, LONGER_ROOM_GB, SONG_DISK_GB, TESTED_MAC_GB } from "./room-limits.ts";

export interface CommandProbe {
  ok: boolean;
  version: string;
}

export interface DoctorInput {
  commands: {
    brew: CommandProbe;
    node: CommandProbe;
    pnpm: CommandProbe;
    uv: CommandProbe;
    ffmpeg: CommandProbe;
    python312: CommandProbe;
    git: CommandProbe;
  };
  /** Omitted in older callers, like the three below: a Mac, not in demo mode. */
  platform?: string;
  /** Demo mode makes no music, so it needs neither the engine nor its tools. */
  demo?: boolean;
  /** The engine's program, not only its folder. */
  engineInstalled?: boolean;
  /** The song library opens with the Node that runs the app. */
  libraryLoads?: boolean;
  /** What is wrong with DATA_DIR or ENGINE_DIR, or null. */
  folderProblem?: string | null;
  /** How to run the installer again: the line the app shows. */
  installer?: string;
  /** Wavesmith is running, whether or not a record leads to it. */
  appRunning?: boolean;
  /** What is to say about the copy that is running, or null. With `note`, nothing is broken. */
  runningCopy?: { detail: string; fix: string; note?: boolean } | null;
  /** The warning that the app shows before a song, or null when it shows none. */
  shortDisk?: ShortDisk | null;
  diskFreeBytes: number;
  weightsPresent: boolean;
  /** Set when a hosted music engine is selected in Settings. The local models are then optional. */
  hosted?: HostedChoice | null;
  port3000: readonly string[];
  port8001: readonly string[];
  /** Meaningful when something is already listening on 8001. */
  engineHealthy: boolean;
  /** Omitted in older callers. A missing CLI is optional and does not fail doctor. */
  grok?: GrokDoctorProbe;
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
  /** Nothing is broken, but it is worth reading. */
  note?: boolean;
}

/** The same as WAVESMITH_NODE_MIN in scripts/use-node.sh. */
export const NODE_MIN = "22.13";

const GB = 1024 * 1024 * 1024;

export function nodeMajor(version: string): number | null {
  const match = /v?(\d+)/.exec(version);
  const major = match?.[1];
  if (!major) return null;
  const value = Number.parseInt(major, 10);
  return Number.isFinite(value) ? value : null;
}

export function doctorChecks(input: DoctorInput): DoctorCheck[] {
  const { commands, platform = "darwin", demo = false, engineInstalled = true, installer = "Run the installer again." } = input;
  const mac = platform === "darwin";
  const system = (name: string) => `Install ${name} with your system's package manager. On Debian and Ubuntu: sudo apt-get install ${name}`;
  const checks: DoctorCheck[] = [
    ...(mac
      ? [tool("Homebrew", commands.brew, "Install Homebrew from https://brew.sh, then run the Wavesmith installer again.")]
      : []),
    nodeCheck(commands.node, mac ? "brew install node@22" : installer),
    tool("pnpm", commands.pnpm, mac ? "brew install pnpm" : installer),
    unlessDemo(demo, tool("uv", commands.uv, mac ? "brew install uv" : installer)),
    unlessDemo(demo, tool("ffmpeg", commands.ffmpeg, mac ? "brew install ffmpeg" : system("ffmpeg"))),
    mac
      ? unlessDemo(demo, tool("Python 3.12", commands.python312, "brew install python@3.12"))
      : linuxPython(commands.python312),
    libraryCheck(input.libraryLoads ?? true, commands.node.version, installer),
    ...(input.folderProblem ? [folderCheck(input.folderProblem)] : []),
    tool("git", commands.git, mac ? "brew install git" : system("git")),
    ...(input.hosted ? [hostedCheck(input.hosted)] : []),
    diskCheck(input.diskFreeBytes, input.weightsPresent || input.hosted != null || demo),
    ...(input.shortDisk && !demo && !input.hosted ? [songRoomNote(input.shortDisk)] : []),
    unlessDemo(demo, engineProgramCheck(engineInstalled, input.hosted ?? null, installer)),
    unlessDemo(demo, weightsCheck(input.weightsPresent, input.hosted ?? null, installer)),
    ...(input.runningCopy ? [{ name: "Running copy", ok: input.runningCopy.note === true, ...input.runningCopy }] : []),
    portCheck("App port 3000", 3000, input.port3000),
    portCheck("Engine port 8001", 8001, input.port8001),
    engineCheck(input),
    grokCheck(input.grok),
  ];
  return checks;
}

export function doctorFailed(checks: readonly DoctorCheck[]): boolean {
  return checks.some((check) => !check.ok);
}

export function formatDoctor(checks: readonly DoctorCheck[]): string {
  const lines: string[] = [];
  for (const check of checks) {
    lines.push(`${!check.ok ? "FAIL" : check.note ? "NOTE" : "OK  "}  ${check.name}`);
    lines.push(`      ${check.detail}`);
    if (!check.ok && check.fix) lines.push(`      Fix: ${check.fix.replaceAll("\n", "\n      ")}`);
    if (check.note && check.fix) lines.push(`      What to do: ${check.fix.replaceAll("\n", "\n      ")}`);
  }
  return `${lines.join("\n")}\n`;
}

function tool(name: string, probe: CommandProbe, fix: string): DoctorCheck {
  if (!probe.ok) return { name, ok: false, detail: `${name} is not installed.`, fix };
  return { name, ok: true, detail: probe.version || `${name} is installed.` };
}

function unlessDemo(demo: boolean, check: DoctorCheck): DoctorCheck {
  if (check.ok || !demo) return check;
  return { name: check.name, ok: true, detail: `${check.detail} Demo mode does not need it.` };
}

function linuxPython(probe: CommandProbe): DoctorCheck {
  return {
    name: "Python 3.12",
    ok: true,
    detail: probe.ok ? probe.version : "Python 3.12 is not installed. uv brings its own when the music engine is installed.",
  };
}

function nodeCheck(node: CommandProbe, fix: string): DoctorCheck {
  if (!node.ok) {
    return { name: "Node.js", ok: false, detail: "Node.js is not installed.", fix };
  }
  const minor = Number(/v?\d+\.(\d+)/.exec(node.version)?.[1] ?? 0);
  const [major, [wantMajor = 0, wantMinor = 0]] = [nodeMajor(node.version), NODE_MIN.split(".").map(Number)];
  if (major == null || major < wantMajor || (major === wantMajor && minor < wantMinor)) {
    return {
      name: "Node.js",
      ok: false,
      detail: `Node.js ${node.version || "is installed"}, and Wavesmith needs Node ${NODE_MIN} or newer.`,
      fix,
    };
  }
  return { name: "Node.js", ok: true, detail: `Node.js ${node.version}` };
}

function libraryCheck(loads: boolean, node: string, installer: string): DoctorCheck {
  const name = "Song library";
  if (loads) return { name, ok: true, detail: "The program that keeps the song library works." };
  return {
    name,
    ok: false,
    detail: `The program that keeps the song library does not work with this Node (${node}). It was built for another Node, or not completely installed.`,
    fix: installer,
  };
}

function folderCheck(problem: string): DoctorCheck {
  const [detail = "", fix = ""] = problem.split("\nFix: ");
  return { name: "Folders in .env", ok: false, detail, fix };
}

function diskCheck(free: number, weightsPresent: boolean): DoctorCheck {
  const need = weightsPresent ? 5 * GB : 25 * GB;
  const needLabel = weightsPresent ? "5" : "25";
  const freeLabel = (free / GB).toFixed(1);
  if (free >= need) {
    return {
      name: "Disk space",
      ok: true,
      detail: `${freeLabel} GB free. About ${needLabel} GB should stay free.`,
    };
  }
  return {
    name: "Disk space",
    ok: false,
    detail: `${freeLabel} GB free. About ${needLabel} GB should stay free.`,
    fix: `Free about ${needLabel} GB, then run the installer again.`,
  };
}

/** The same limits as the warning on the Create page. The song can still be made, so it is no failure. */
function songRoomNote({ memoryGb, freeGb, forSong }: ShortDisk): DoctorCheck {
  const free = `The startup disk has ${freeGb} GB free, and this computer has ${memoryGb} GB of memory.`;
  return {
    name: "Room for making songs",
    ok: true,
    note: true,
    detail: forSong
      ? `${free} What does not fit in memory goes to that disk: one song took up to ${SONG_DISK_GB} GB of it on one Mac with ${TESTED_MAC_GB} GB. Keep about ${DISK_ROOM_GB} GB free. A disk that fills up can stop every program.`
      : `${free} That is enough for a song. For Make it longer, keep about ${LONGER_ROOM_GB} GB free.`,
  };
}

function hostedCheck(hosted: HostedChoice): DoctorCheck {
  if (hosted.hasKey) {
    return {
      name: "Music engine",
      ok: true,
      detail: `${hosted.name} is selected in Settings and makes new songs. Its key was not checked.`,
    };
  }
  return {
    name: "Music engine",
    ok: false,
    detail: `${hosted.name} is selected in Settings, but there is no key for it.`,
    fix: `Add the key in Settings, set ${hosted.keyEnv}, or set Music engine back to "This computer".`,
  };
}

function engineProgramCheck(installed: boolean, hosted: HostedChoice | null, installer: string): DoctorCheck {
  const name = "Engine program";
  if (installed) return { name, ok: true, detail: "The music engine is installed." };
  if (hosted) {
    return { name, ok: true, detail: `The music engine is not installed on this computer. ${hosted.name} does not need it.` };
  }
  return {
    name,
    ok: false,
    detail: "The music engine is not in Wavesmith's folder, or not completely.",
    fix: installer,
  };
}

function weightsCheck(present: boolean, hosted: HostedChoice | null, installer: string): DoctorCheck {
  if (present) return { name: "Model weights", ok: true, detail: "The music models are on disk." };
  if (hosted) {
    return {
      name: "Model weights",
      ok: true,
      detail: `The music models are not downloaded. ${hosted.name} does not need them. Section edits, Make it longer and Enhance do.`,
    };
  }
  return {
    name: "Model weights",
    ok: false,
    detail: "The music models are not downloaded yet.",
    fix: installer,
  };
}

function portCheck(name: string, port: number, addresses: readonly string[]): DoctorCheck {
  const assessment = assessPort(port, addresses);
  return {
    name,
    ok: assessment.ok,
    detail: assessment.detail,
    ...(assessment.fix ? { fix: assessment.fix } : {}),
  };
}

function grokCheck(probe: GrokDoctorProbe | undefined): DoctorCheck {
  if (!probe) {
    return { name: "Grok Build", ok: true, detail: "Grok Build was not checked." };
  }
  if (probe.pathRejected) {
    return {
      name: "Grok Build",
      ok: false,
      detail: "GROK_BIN must be an absolute path, or start with ~/.",
      fix: "Set GROK_BIN to the grok binary, for example ~/.grok/bin/grok.",
    };
  }
  if (!probe.found) {
    return {
      name: "Grok Build",
      ok: true,
      detail: "Grok Build CLI is not installed. Subscription lyrics stay off until it is.",
    };
  }
  if (!probe.versionOk) {
    return {
      name: "Grok Build",
      ok: false,
      detail: probe.path
        ? `Found ${probe.path}, but it did not report a Grok version.`
        : "Grok Build did not report a version.",
      fix: "Reinstall the Grok Build CLI from https://x.ai/cli",
    };
  }
  if (probe.auth === "unauthenticated") {
    return {
      name: "Grok Build",
      ok: false,
      detail: `${probe.version} is not signed in.`,
      fix: "Open Terminal and run `grok login`.",
    };
  }
  if (probe.auth === "failed") {
    return {
      name: "Grok Build",
      ok: false,
      detail: probe.authDetail || "The sign-in probe failed.",
      fix: "Open Terminal and run `grok login`, then run wavesmith doctor --deep again.",
    };
  }
  if (probe.auth === "ok") {
    return { name: "Grok Build", ok: true, detail: `${probe.version} is signed in.` };
  }
  return {
    name: "Grok Build",
    ok: true,
    detail: `${probe.version}. Sign-in was not checked. Run wavesmith doctor --deep to check it.`,
  };
}

function engineCheck(input: DoctorInput): DoctorCheck {
  if (input.port8001.length === 0) {
    const name = "Engine health";
    if (input.demo) return { name, ok: true, detail: "The engine is not running. Demo mode does not need it." };
    if (input.hosted) return { name, ok: true, detail: `The engine on this computer is not running. ${input.hosted.name} does not need it.` };
    if (!input.appRunning) return { name, ok: true, detail: "The engine is not running. It starts together with Wavesmith." };
    if (input.engineInstalled === false) return { name, ok: true, detail: "The engine is not running, because it is not installed." };
    return {
      name,
      ok: true,
      note: true,
      detail:
        "Wavesmith is running, and its engine is not there yet. That is normal for a while after a start. If it stays like this, run: wavesmith stop, then: wavesmith start",
    };
  }
  if (input.engineHealthy) {
    return { name: "Engine health", ok: true, detail: "The engine answered on 127.0.0.1:8001." };
  }
  return {
    name: "Engine health",
    ok: false,
    detail: "Something is on port 8001, and it did not answer a health check.",
    fix: "Run: wavesmith stop && wavesmith start",
  };
}
