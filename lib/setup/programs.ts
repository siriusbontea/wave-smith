/**
 * lib/setup/programs.ts — finding and starting helper programs for setup.
 *
 * A program started here gets only the settings it needs. The keys Wavesmith
 * may hold for paid services are not passed on.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** On PATH, or where Homebrew and uv put things: an app started from the Dock has a short PATH. */
export function findProgram(name: string): string | null {
  const dirs = [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(/*turbopackIgnore: true*/ os.homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  for (const dir of dirs) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(/*turbopackIgnore: true*/ dir, name);
    try {
      fs.accessSync(/*turbopackIgnore: true*/ file, fs.constants.X_OK);
      if (fs.statSync(/*turbopackIgnore: true*/ file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
  return null;
}

const PASSED_ON =
  /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TEMP|TMP|LANG|LC_\w+|SYSTEMROOT|LD_LIBRARY_PATH|CUDA_\w+|NVIDIA_\w+|MAX_\w+_VRAM|XDG_\w+|SSL_CERT_\w+|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE|(HTTPS?|ALL|NO)_PROXY|UV_\w+|HF_HOME|HF_ENDPOINT|HF_HUB_\w+|MODELSCOPE_CACHE)$/i;

export function helperEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([key]) => PASSED_ON.test(key));
  return { ...Object.fromEntries(kept), ...extra } as NodeJS.ProcessEnv;
}

/** Standard output, or null when it fails, takes too long or prints too much. */
export function readProgram(file: string, args: string[], timeoutMs: number, env = helperEnv()): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 256 * 1024, env },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}
