/**
 * cli/plans.ts — update and uninstall stay away from songs unless asked.
 * .env is never deleted. The model download is deleted only with an explicit yes.
 * data/ and engine/ follow DATA_DIR and ENGINE_DIR. The checkout itself stays,
 * because those folders live inside it.
 * The tools folder and the state folder are never removed whole. Only names that
 * Wavesmith gives are, and then the folder when nothing is left in it. So songs or
 * anything else in there stay, also when this command did not know of them.
 */

import path from "node:path";
import { loadEnv, type EnvText } from "./envfile.ts";

export function updateCommands(): string[][] {
  return [
    ["git", "pull", "--ff-only"],
    // Without a terminal, pnpm would refuse to replace packages that another pnpm installed.
    ["pnpm", "install", "--config.confirm-modules-purge=false"],
    ["pnpm", "db:migrate"],
    ["pnpm", "build"],
  ];
}

export interface UninstallLink {
  link: string;
  target: string;
}

export interface UninstallPlan {
  remove: string[];
  /** Symlinks. The link is removed. The folder it points at is not. */
  unlink: UninstallLink[];
  keep: string[];
  notes: string[];
  /** Folders to remove when nothing is left in them, in this order. */
  removeEmpty: string[];
  /** Asked for, but something that is kept is in it. */
  refused: string[];
}

export interface UninstallInspect {
  realpath(target: string): string;
  isSymlink(target: string): boolean;
  /** Names in a folder. Empty when it can't be read. */
  list(target: string): string[];
}

/** What the installer puts in its tools folder. Its bin/ is shared, so there it is names, not the folder. */
const OWN_TOOL = /^(uv|node|node-v[\d.]+|pnpm-[\d.]+|download\.\w+)$/;
export const OWN_TOOL_LINKS = ["bin/node", "bin/pnpm", "bin/uv"] as const;
/** What the wavesmith command and the setup page put in the state folder. */
const OWN_STATE = /^(root|update(-step)?\.json(\.new)?|wavesmith\.(pid|log)|setup-ui\.(pid(\.\w+)?|log)|installer-port|(start|update)\.lock(\.stale\.\d+)?)$/;

function contains(folder: string, target: string): boolean {
  const rel = path.relative(folder, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function resolveConfiguredDir(
  root: string,
  envText: EnvText,
  key: string,
  fallback: string,
  processEnv: Record<string, string | undefined>,
): string {
  return path.resolve(root, loadEnv(envText, processEnv)[key] || fallback);
}

export function planUninstall(input: {
  root: string;
  home: string;
  stateDir: string;
  deleteData: boolean;
  deleteWeights: boolean;
  dataDir: string;
  engineDir: string;
  /** Linux: the installer's own Node, pnpm and uv. */
  toolsDir?: string;
  inspect?: UninstallInspect;
}): UninstallPlan {
  const candidates = [
    `${input.home}/.local/bin/wavesmith`,
    `${input.home}/Applications/Wavesmith.app`,
    `${input.home}/Library/LaunchAgents/com.wavesmith.login.plist`,
  ];
  const ours = [input.stateDir, ...(input.toolsDir ? [input.toolsDir] : [])];
  const keep = [`${input.root}/.env`];
  if (input.deleteData) candidates.push(input.dataDir);
  else keep.push(input.dataDir);
  if (input.deleteWeights) candidates.push(input.engineDir);
  else keep.push(input.engineDir);
  const unlink: UninstallLink[] = [];
  const notes: string[] = [];
  const real = (target: string): string => {
    try {
      return input.inspect?.realpath(target) ?? target;
    } catch {
      return target;
    }
  };
  // As written and as it is on disk: removing a link on the way to a kept folder would lose that too.
  const places = (target: string) => [path.resolve(target), path.resolve(real(target))];
  const keptPlaces = keep.map((kept) => ({ kept, at: places(kept) }));
  const refused: string[] = [];
  const keptIn = (target: string) =>
    keptPlaces.find(({ at }) => places(target).some((folder) => at.some((place) => contains(folder, place))))?.kept;
  const remove: string[] = [];
  const removeEmpty: string[] = [];
  const isLink = (target: string) => {
    try {
      return input.inspect?.isSymlink(target) ?? false;
    } catch {
      return false;
    }
  };
  const isPlanned = (candidate: string, own: "tools" | "state" | null): boolean => {
    const kept = keptIn(candidate);
    // A folder with the whole install in it is refused where it would be removed, with the reason.
    const holdsInstall = places(candidate).some((folder) => places(input.root).some((place) => contains(folder, place)));
    if (holdsInstall) return true;
    if (own) {
      const tools = own === "tools";
      // Only the link would go, and that is the way to something that is kept.
      if (isLink(candidate)) {
        if (kept !== undefined) notes.push(`${candidate} stays, because ${kept} is kept.`);
        return kept === undefined;
      }
      const names = input.inspect?.list(candidate) ?? [];
      const files = names.filter((name) => (tools ? OWN_TOOL : OWN_STATE).test(name));
      if (tools) files.unshift(...OWN_TOOL_LINKS.filter((link) => input.inspect?.list(`${candidate}/bin`).includes(link.slice(4))));
      // It marks a folder of the person's choice as Wavesmith's, so it goes last. In a data folder it belongs to the songs.
      if (!tools && kept === undefined && names.includes("setup-progress.json")) files.push("setup-progress.json");
      remove.push(...files.map((name) => `${candidate}/${name}`).filter((file) => keptIn(file) === undefined));
      if (tools) removeEmpty.push(real(`${candidate}/bin`));
      removeEmpty.push(real(candidate));
      return false;
    }
    if (kept === undefined) return true;
    refused.push(`Refusing to delete ${candidate}. ${kept} is in it, and that is kept.`);
    return false;
  };
  const planned = [
    ...ours.filter((folder) => isPlanned(folder, folder === input.toolsDir ? "tools" : "state")),
    ...candidates.filter((candidate) => isPlanned(candidate, null)),
  ];
  for (const candidate of planned) {
    const placed = placePlannedPath(candidate, input.inspect);
    if (placed.unlink) {
      unlink.push(placed.unlink);
      notes.push(placed.note);
    } else {
      remove.push(placed.remove);
    }
  }
  return { remove, removeEmpty, unlink, keep, notes, refused };
}

/** A symlink stays a link in the plan. Its real path is named, and it is not a recursive delete. */
function placePlannedPath(
  candidate: string,
  inspect: UninstallInspect | undefined,
): { remove: string; unlink?: UninstallLink; note: string } {
  if (!inspect) return { remove: candidate, note: "" };
  let symlink = false;
  try {
    symlink = inspect.isSymlink(candidate);
  } catch {
    symlink = false;
  }
  if (!symlink) {
    try {
      return { remove: inspect.realpath(candidate), note: "" };
    } catch {
      return { remove: candidate, note: "" };
    }
  }
  let target = candidate;
  try {
    target = inspect.realpath(candidate);
  } catch {
    target = candidate;
  }
  return {
    remove: candidate,
    unlink: { link: candidate, target },
    note: `Unlinking ${candidate}. It points at ${target}, which stays.`,
  };
}

/** Drop the installer's PATH lines and leave the rest of the profile alone. */
export function stripWavesmithPath(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] === "# Wavesmith") {
      const next = lines[i + 1] ?? "";
      if (next.includes(".local/bin") && next.includes("PATH")) i += 1;
      continue;
    }
    out.push(lines[i] ?? "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

export function lastLines(text: string, count: number): string {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.slice(Math.max(0, lines.length - count)).join("\n");
}
