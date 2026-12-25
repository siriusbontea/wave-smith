/**
 * lib/setup/memory-room.ts — is there room on the disk for a song made here?
 *
 * While the engine turns a song into sound it needs more memory than many
 * computers have. macOS then writes the rest to swap files on the startup disk,
 * and a disk that fills up stops everything. So a computer with less memory than
 * the engine's measured peak gets a warning when that disk is short. It is never
 * a refusal: the figures are from one Mac (room-limits.ts).
 *
 * Which disk: macOS says where its swap files go (`sysctl vm.swapfileprefix`), and
 * they grow until that disk is full. On Linux swap is a partition or a file of a
 * fixed size, so free space on a disk says nothing about it, and nothing is shown.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DISK_ROOM_GB, ENGINE_PEAK_GB, GB, LOADED_ROOM_GB, LONGER_ROOM_GB } from "@/lib/setup/room-limits";

export interface ShortDisk {
  /** Not told to a paired phone, like freeGb. */
  memoryGb?: number;
  freeGb?: number;
  /** Short for a song. False: only for making one longer, which loads another model and needs more. */
  forSong: boolean;
}

let prefix: string | null | undefined;

/** The folder macOS writes swap files to, or null when nobody can say. */
function swapFolder(): string | null {
  if (process.platform !== "darwin") return null;
  if (prefix === undefined) {
    try {
      prefix = execFileSync("/usr/sbin/sysctl", ["-n", "vm.swapfileprefix"], { encoding: "utf8", timeout: 2000 }).trim() || null;
    } catch {
      prefix = null;
    }
  }
  return prefix ? path.dirname(prefix) : null;
}

/** The figures for a warning, or null when there is room or nothing can be said. */
export function shortDisk(memoryGb: number, freeGb: number | null, loaded: boolean): ShortDisk | null {
  if (freeGb === null || memoryGb >= ENGINE_PEAK_GB || freeGb >= LONGER_ROOM_GB) return null;
  return { memoryGb: Math.round(memoryGb), freeGb: Math.floor(freeGb), forSong: freeGb < (loaded ? LOADED_ROOM_GB : DISK_ROOM_GB) };
}

export function readShortDisk(loaded: boolean): ShortDisk | null {
  const folder = swapFolder();
  let freeGb: number | null = null;
  if (folder) {
    try {
      const disk = fs.statfsSync(folder);
      freeGb = (disk.bavail * disk.bsize) / GB;
    } catch {
      freeGb = null;
    }
  }
  return shortDisk(os.totalmem() / GB, freeGb, loaded);
}

/** A phone hears whether the computer is short of room, and nothing about its size. */
export function forPhone(short: ShortDisk | null): ShortDisk | null {
  return short && { forSong: short.forSong };
}
