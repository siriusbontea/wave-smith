/**
 * lib/setup/model-files.ts — is a planning model whole on disk?
 *
 * A download can be stopped, and the engine itself accepts any folder that is
 * not empty. So a model counts as "ready" only when every file it needs is there
 * and each weight file is exactly as long as its own header says. The files
 * are treated as untrusted: sizes are capped and links are not followed.
 */
import fs from "node:fs";
import path from "node:path";
import { enginePath } from "@/lib/engine/paths";
import type { PlanningModelName } from "./recommend";

/**
 * What the engine needs beside the weights. The published models also hold
 * added_tokens.json, merges.txt, special_tokens_map.json and vocab.json, but the
 * tokenizer is the same without them (docs/ENGINE_NOTES.md §2a). A model without
 * them works, so it must not be called damaged.
 */
const NEEDED_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "chat_template.jinja"];
const MAX_HEADER_BYTES = 16 * 1024 * 1024;
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 5000;

export function modelFolder(name: PlanningModelName): string {
  return enginePath("checkpoints", name);
}

function fileStat(file: string): fs.Stats | null {
  try {
    const stat = fs.statSync(/*turbopackIgnore: true*/ file);
    return stat.isFile() && stat.size > 0 ? stat : null;
  } catch {
    return null;
  }
}

/** Answers by path, size and time, because Settings asks every few seconds. */
const checked = new Map<string, { key: string; whole: boolean }>();

/** A safetensors file: 8 bytes with the header's length, the header as JSON, then the tensors. */
export function weightsWhole(file: string): boolean {
  const stat = fileStat(file);
  if (!stat) return false;
  const key = `${stat.size}:${stat.mtimeMs}`;
  const known = checked.get(file);
  if (known?.key === key) return known.whole;
  const whole = readWhole(file, stat.size);
  checked.set(file, { key, whole });
  return whole;
}

function readWhole(file: string, size: number): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(/*turbopackIgnore: true*/ file, "r");
    const start = Buffer.alloc(8);
    if (fs.readSync(fd, start, 0, 8, 0) !== 8) return false;
    const headerBytes = Number(start.readBigUInt64LE());
    if (headerBytes < 2 || headerBytes > MAX_HEADER_BYTES || headerBytes + 8 > size) return false;
    const header = Buffer.alloc(headerBytes);
    if (fs.readSync(fd, header, 0, headerBytes, 8) !== headerBytes) return false;
    const tensors = JSON.parse(header.toString("utf8")) as Record<string, { data_offsets?: unknown } | null>;
    let end = 0;
    for (const [name, tensor] of Object.entries(tensors)) {
      if (name === "__metadata__") continue;
      const to = Array.isArray(tensor?.data_offsets) ? (tensor.data_offsets[1] as unknown) : null;
      if (typeof to !== "number") return false;
      if (to > end) end = to;
    }
    return end > 0 && size === 8 + headerBytes + end;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

function allPartsWhole(folder: string): boolean {
  const index = path.join(/*turbopackIgnore: true*/ folder, "model.safetensors.index.json");
  const stat = fileStat(index);
  if (!stat || stat.size > MAX_INDEX_BYTES) return false;
  try {
    const { weight_map: map } = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ index, "utf8")) as {
      weight_map?: Record<string, unknown>;
    };
    const parts = [...new Set(Object.values(map ?? {}))];
    return (
      parts.length > 0 &&
      parts.length <= 100 &&
      parts.every(
        (part) =>
          typeof part === "string" &&
          /^[\w-]+\.safetensors$/.test(part) &&
          weightsWhole(path.join(/*turbopackIgnore: true*/ folder, part)),
      )
    );
  } catch {
    return false;
  }
}

export function modelReady(name: PlanningModelName): boolean {
  const folder = modelFolder(name);
  return (
    NEEDED_FILES.every((file) => fileStat(path.join(/*turbopackIgnore: true*/ folder, file)) !== null) &&
    (weightsWhole(path.join(/*turbopackIgnore: true*/ folder, "model.safetensors")) || allPartsWhole(folder))
  );
}

/** The engine's own test for Standard: any weight file by name (`_contains_model_weights`). */
const WEIGHT_FILES = ["model.safetensors", "pytorch_model.bin", "diffusion_pytorch_model.safetensors", "diffusion_pytorch_model.bin"];

export function engineFindsStandard(): boolean {
  const folder = modelFolder("acestep-5Hz-lm-1.7B");
  return WEIGHT_FILES.flatMap((file) => [file, `${file}.index.json`]).some((file) =>
    fs.existsSync(path.join(/*turbopackIgnore: true*/ folder, file)),
  );
}

/** No song model, text encoder or VAE here: the engine that answers keeps its files elsewhere. */
export function noEngineModelsHere(): boolean {
  return ["acestep-v15-turbo", "Qwen3-Embedding-0.6B", "vae"].every(
    (name) => !fs.existsSync(/*turbopackIgnore: true*/ enginePath("checkpoints", name)),
  );
}

/**
 * Bytes that have arrived in a folder, including the downloader's own unfinished files. It writes the pieces of a
 * file wherever they belong, so an unfinished file says its full length long before that much is there.
 */
export function folderBytes(folder: string): number {
  let total = 0;
  let seen = 0;
  const open = [folder];
  for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(/*turbopackIgnore: true*/ dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return total;
      const full = path.join(/*turbopackIgnore: true*/ dir, entry.name);
      if (entry.isDirectory()) open.push(full);
      else if (entry.isFile()) {
        try {
          const { size, blocks } = fs.lstatSync(/*turbopackIgnore: true*/ full);
          total += Math.min(size, blocks * 512);
        } catch {
          // Renamed or removed while we looked.
        }
      }
    }
  }
  return total;
}

/** Free bytes on the disk that holds this folder, which may not exist yet. */
export function freeBytes(folder: string): number | null {
  for (let dir = path.resolve(/*turbopackIgnore: true*/ folder); ; dir = path.dirname(dir)) {
    try {
      const stat = fs.statfsSync(/*turbopackIgnore: true*/ dir);
      return stat.bavail * stat.bsize;
    } catch {
      if (path.dirname(dir) === dir) return null;
    }
  }
}
