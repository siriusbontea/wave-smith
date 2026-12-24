/**
 * lib/writer/grok-cli.ts — writing through the person's Grok subscription.
 *
 * xAI offers no sign-in that a third-party app may use for subscription
 * access, so Wavesmith does the one supportable thing: it runs the person's
 * own installed `grok` command, once per request, the same way they could
 * from a terminal. Requests count against their Grok plan.
 *
 * Safeguards, each deliberate:
 *   - Private settings folder (GROK_HOME under DATA_DIR). The CLI otherwise
 *     attaches the person's global rules, plugins, hooks and skill list to
 *     every request; those are theirs, irrelevant to songwriting, and would
 *     be sent to xAI each time. A private folder also keeps these requests
 *     out of their own Grok session history. Measured: about a sixth of the
 *     plan usage per request compared with the default setup.
 *   - Their login is used in place: GROK_AUTH_PATH tells the CLI where its
 *     own credential file is. Wavesmith never opens, reads or copies it.
 *   - Empty, throwaway working directory, so there is no project to read.
 *   - Tools cut down to one harmless built-in (an empty --tools list is not
 *     accepted), web search off, one turn only, and never --always-approve.
 *   - No shell: arguments are passed as an array, so nothing in a prompt can
 *     be interpreted as a command.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { env } from "@/lib/env";
import { WriterError, type CompletionRequest, type TextWriter, type WriterStatus } from "./types";

/** Where the Grok CLI installs itself, and where to find it on PATH. */
export function findGrokBinary(): string | null {
  const candidates = [
    process.env.GROK_BIN,
    path.join(os.homedir(), ".grok", "bin", "grok"),
    ...(process.env.PATH ?? "").split(path.delimiter).map((dir) => (dir ? path.join(dir, "grok") : "")),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      /* not here — keep looking */
    }
  }
  return null;
}

/** Environment for every `grok` run: private settings, the person's own login. */
export function grokEnv(): NodeJS.ProcessEnv {
  const home = path.join(env.dataDir, "grok-cli");
  fs.mkdirSync(home, { recursive: true });
  const off = "0";
  return {
    ...process.env,
    GROK_HOME: home,
    // Path only — the CLI reads its own file; Wavesmith does not.
    GROK_AUTH_PATH: process.env.GROK_AUTH_PATH || path.join(os.homedir(), ".grok", "auth.json"),
    // The CLI can also import rules, skills, hooks and servers from other
    // coding tools' settings. None of that belongs in a lyric request.
    ...Object.fromEntries(
      ["CLAUDE", "CURSOR", "CODEX"].flatMap((tool) =>
        ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"].map((part) => [`GROK_${tool}_${part}_ENABLED`, off]),
      ),
    ),
  };
}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function run(bin: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const proc = spawn(bin, args, { cwd, env: grokEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill("SIGTERM");
    }, timeoutMs);
    proc.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    proc.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    proc.on("error", () => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr, timedOut });
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/**
 * The CLI keeps a transcript of every run under <its home>/sessions/<folder
 * it ran in>, and a search index beside them (session_search.sqlite) that
 * holds a second copy of each request and answer. Wavesmith has no use for
 * either — the lyrics are already in the song — so both are removed when a
 * run ends. This home belongs to Wavesmith alone, so nothing else loses its
 * history; the CLI rebuilds an empty index on its next run. Exported for tests.
 */
export function forgetGrokSession(home: string, runDir: string): void {
  const sessions = path.join(home, "sessions");
  const marker = path.basename(runDir);
  let entries: string[];
  try {
    entries = fs.readdirSync(/*turbopackIgnore: true*/ sessions);
  } catch {
    return; // no transcripts kept
  }
  for (const entry of entries) {
    // Transcript folders are the run folder's full path, percent-encoded.
    const transcript = entry.endsWith(marker);
    const searchIndex = entry.startsWith("session_search.sqlite"); // + -wal / -shm
    if (transcript || searchIndex) fs.rmSync(path.join(sessions, entry), { recursive: true, force: true });
  }
}

/** A fresh empty folder for one run; it and the run's transcript are removed afterwards. */
async function inEmptyDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-grok-"));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    forgetGrokSession(path.join(env.dataDir, "grok-cli"), dir);
  }
}

/** Arguments for one single-turn, tool-less, web-less request. Exported for tests. */
export function grokArgs(req: CompletionRequest, model: string): string[] {
  return [
    "--single",
    req.user,
    "--output-format",
    "json",
    "--max-turns",
    "1",
    "--disable-web-search",
    "--no-memory",
    "--no-subagents",
    "--no-plan",
    // One read-only tool that has nothing to read in an empty folder. The CLI
    // ignores an allow-list that names no real tool and leaves everything on.
    "--tools",
    "list_dir",
    "--system-prompt-override",
    req.system,
    ...(model ? ["--model", model] : []),
  ];
}

/** Read the CLI's JSON result. Exported for tests. */
export function parseGrokResult(stdout: string): string {
  let body: { text?: unknown; result?: unknown; is_error?: unknown; subtype?: unknown };
  try {
    body = JSON.parse(stdout) as typeof body;
  } catch {
    throw new WriterError("The Grok app returned something Wavesmith could not read. Try again.");
  }
  const text = typeof body.text === "string" ? body.text : typeof body.result === "string" ? body.result : "";
  if (body.is_error === true) {
    throw new WriterError(`Grok reported a problem: ${text.slice(0, 300) || "no details given"}`);
  }
  if (!text.trim()) throw new WriterError("Grok returned no text. Try again.");
  return text;
}

export interface GrokCliInfo {
  installed: boolean;
  signedIn: boolean;
  models: string[];
  defaultModel: string | null;
}

/** Parse `grok models` output. Exported for tests. */
export function parseGrokModels(output: string): Omit<GrokCliInfo, "installed"> {
  const signedIn = /logged in/i.test(output) && !/not (authenticated|logged in)/i.test(output);
  const models: string[] = [];
  let defaultModel: string | null = null;
  for (const line of output.split("\n")) {
    const m = /^\s*[*-]\s+(\S+)(\s+\(default\))?\s*$/.exec(line);
    if (!m) continue;
    models.push(m[1]!);
    if (m[2]) defaultModel = m[1]!;
  }
  return { signedIn, models, defaultModel };
}

const INFO_TTL_MS = 60_000;
const globalForGrok = globalThis as unknown as {
  __wavesmithGrokInfo?: { at: number; info: GrokCliInfo };
};

/** Is the Grok app installed and signed in, and which models does the plan
 *  offer? `grok models` answers all three without spending a request. Cached
 *  for a minute — the health check asks often. */
export async function grokCliInfo(force = false): Promise<GrokCliInfo> {
  const cached = globalForGrok.__wavesmithGrokInfo;
  if (!force && cached && Date.now() - cached.at < INFO_TTL_MS) return cached.info;

  const bin = findGrokBinary();
  let info: GrokCliInfo = { installed: false, signedIn: false, models: [], defaultModel: null };
  if (bin) {
    const result = await inEmptyDir((dir) => run(bin, ["models"], dir, 20_000));
    info = { installed: true, ...parseGrokModels(`${result.stdout}\n${result.stderr}`) };
  }
  globalForGrok.__wavesmithGrokInfo = { at: Date.now(), info };
  return info;
}

export class GrokCliWriter implements TextWriter {
  readonly provider = "grok-cli" as const;

  /** @param model "" uses the CLI's own default. */
  constructor(private readonly model: string) {}

  async status(): Promise<WriterStatus> {
    const info = await grokCliInfo();
    if (!info.installed) {
      return { available: false, reason: "The Grok app is not installed on this computer.", model: null };
    }
    if (!info.signedIn) {
      return {
        available: false,
        reason: "The Grok app is not signed in. Open a terminal and run: grok login",
        model: null,
      };
    }
    return { available: true, reason: null, model: this.model || info.defaultModel };
  }

  async complete(req: CompletionRequest): Promise<string> {
    const bin = findGrokBinary();
    if (!bin) throw new WriterError("The Grok app is not installed on this computer.");
    const result = await inEmptyDir((dir) =>
      run(bin, grokArgs(req, this.model), dir, req.timeoutMs ?? 120_000),
    );
    if (result.timedOut) throw new WriterError("Grok took too long to answer. Try again.");
    if (result.code !== 0) {
      const detail = `${result.stderr}\n${result.stdout}`;
      if (/not (authenticated|logged in)|login/i.test(detail)) {
        // Sign-in state changed since the last check — forget the cached answer.
        delete globalForGrok.__wavesmithGrokInfo;
        throw new WriterError("The Grok app is not signed in. Open a terminal and run: grok login");
      }
      if (/usage limit|rate limit|quota/i.test(detail)) {
        throw new WriterError("Your Grok plan's usage limit has been reached for now.");
      }
      const tail = result.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300);
      throw new WriterError(`The Grok app stopped with an error${tail ? `: ${tail}` : "."}`);
    }
    return parseGrokResult(result.stdout);
  }
}
