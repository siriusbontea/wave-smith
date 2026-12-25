/**
 * lib/audio/ffmpeg.ts — server-side media tooling via the real ffmpeg binary
 * (Homebrew, spec §3). M4 uses it to encode MP3 downloads from the WAV master;
 * M5 reuses spawnFfmpeg for the stems ZIP path.
 *
 * MP3s are cached next to the master (<songDir>/take.mp3) so repeat downloads
 * are instant and survive restarts.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The end of what a program said, in whole lines. A path cut in the middle would no
 * longer be known as one of this computer's folders (lib/phone/hide-folders.ts).
 */
export function lastOutput(text: string, max: number): string {
  const all = text.trim();
  if (all.length <= max) return all;
  const end = all.slice(-max);
  const line = end.indexOf("\n");
  if (all[all.length - max - 1] === "\n") return end;
  return line === -1 ? all.slice(all.lastIndexOf("\n") + 1) : end.slice(line + 1);
}

/** Run ffmpeg with the given args; resolve on exit 0, reject with stderr tail. */
export function spawnFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", ["-y", "-loglevel", "error", ...args]);
    let stderr = "";
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    proc.on("error", (err) =>
      reject(new Error(`ffmpeg not available: ${err.message} (install via Homebrew)`)),
    );
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${lastOutput(stderr, 400)}`)),
    );
  });
}

/**
 * Encode (or reuse a cached) 320k MP3 from a WAV master. Returns the absolute
 * mp3 path. Encodes to a .part file then renames — never leaves a truncated
 * mp3 in the cache if the process dies mid-encode.
 */
export async function ensureMp3(wavAbsPath: string): Promise<string> {
  const mp3Path = wavAbsPath.replace(/\.[^.]+$/, ".mp3");
  if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 0) return mp3Path;
  const tmp = `${mp3Path}.part-${process.pid}`;
  try {
    await spawnFfmpeg(["-i", wavAbsPath, "-codec:a", "libmp3lame", "-b:a", "320k", tmp]);
    fs.renameSync(tmp, mp3Path);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return mp3Path;
}

/**
 * Duration in seconds via ffprobe. Null when ffprobe is missing or the file
 * can't be read — callers decide whether a missing probe is fatal. `format`
 * makes ffprobe read the file as that and nothing else.
 */
export function probeDurationSeconds(filePath: string, format?: "mp3" | "wav"): Promise<number | null> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      ...(format ? ["-f", format] : []),
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (d: Buffer) => {
      out += d.toString();
    });
    proc.on("error", () => resolve(null));
    proc.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const n = Number(out.trim());
      resolve(Number.isFinite(n) ? n : null);
    });
  });
}

/**
 * Append silence so a Complete upload is already the target length.
 * v0.1.8 does not pad `complete` itself (ENGINE_NOTES). Returns a temp wav
 * the caller must delete.
 */
export async function padSilenceSeconds(inputAbs: string, padS: number): Promise<string> {
  const dir = fs.mkdtempSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ os.tmpdir(), "ws-extend-"));
  const out = path.join(/*turbopackIgnore: true*/ dir, "padded.wav");
  const dur = Math.max(0.1, padS).toFixed(3);
  try {
    await spawnFfmpeg(["-i", inputAbs, "-af", `apad=pad_dur=${dur}`, "-c:a", "pcm_s16le", out]);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  return out;
}

/** Remove a file created by padSilenceSeconds, including its temp directory. */
export function removePaddedFile(paddedAbs: string | null): void {
  if (!paddedAbs) return;
  fs.rmSync(path.dirname(paddedAbs), { recursive: true, force: true });
}

/** Suggest a filesystem-safe download filename from a song title. */
export function safeFilename(title: string, ext: string): string {
  const base = title
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80) || "wavesmith-song";
  return `${base}.${ext}`;
}
