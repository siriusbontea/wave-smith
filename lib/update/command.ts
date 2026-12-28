/**
 * lib/update/command.ts — runs `wavesmith update …`, as a person would type it. Server only.
 *
 * The command decides what an update does and when it is refused. The app only starts it and
 * shows what it said. It goes on as a process of its own (cli/update.ts), so it outlives the app.
 */
import path from "node:path";
import { startProgram } from "@/cli/start-program";

export interface CommandAnswer {
  /** Null when it could not be run, or was ended because it took too long. */
  code: number | null;
  stdout: string;
  stderr: string;
}

export type RunCommand = (args: string[]) => Promise<CommandAnswer>;

/**
 * Only for a command that hangs. git itself gives up on a site that sends nothing for 30 seconds
 * (cli/real-io.ts), so a slow line on which data still arrives is left alone.
 */
export const COMMAND_LIMIT_MS = 15 * 60_000;

/**
 * The variables that `wavesmith start` had (cli/supervise.ts). Next adds the values of .env to its own,
 * and with those the Wavesmith that starts after the update would not see a change in that file.
 */
export function commandEnv(env: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  const names = env.WAVESMITH_STARTED_WITH?.split(",");
  return (names ? Object.fromEntries(names.map((name) => [name, env[name]])) : { ...env }) as NodeJS.ProcessEnv;
}

export const runWavesmith = (args: string[], limitMs = COMMAND_LIMIT_MS): Promise<CommandAnswer> =>
  new Promise((resolve) => {
    const child = startProgram(path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "wavesmith"), args, {
      cwd: process.cwd(),
      env: commandEnv(),
      // A group of its own, so that what it started ends with it when it takes too long.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const said = { stdout: "", stderr: "" };
    child.stdout?.on("data", (chunk: Buffer) => (said.stdout += chunk.toString("utf8")));
    child.stderr?.on("data", (chunk: Buffer) => (said.stderr += chunk.toString("utf8")));
    const end = (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, ...said });
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has just ended.
      }
      end(null);
    }, limitMs);
    child.on("error", () => end(null));
    child.on("close", (code) => end(code));
  });
