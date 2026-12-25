/**
 * cli/uninstall-report.ts — what `wavesmith uninstall` says at its end: what it
 * removed, what stays and how large that is, and the one line that removes the folder.
 */
import path from "node:path";
import { shellPath } from "./setup-command.ts";

/** As a person reads a size. Thousand millions, like the Finder and the download figures. */
export function sizeText(bytes: number | null): string {
  if (bytes === null) return "size not known";
  if (bytes >= 9.95e9) return `${Math.round(bytes / 1e9)} GB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return "less than 1 MB";
}

export interface CacheFolder {
  folder: string;
  words: string;
}

/**
 * Where the programs that setup used keep what they downloaded. Several of these are
 * shared with other projects, so they are named with their size and never removed.
 */
export function cacheFolders(input: { platform: string; home: string; root: string; env: Record<string, string | undefined> }): CacheFolder[] {
  const { home, root, env } = input;
  const mac = input.platform === "darwin";
  const caches = env.XDG_CACHE_HOME || `${home}/.cache`;
  const pnpm = env.PNPM_HOME || (env.XDG_DATA_HOME ? `${env.XDG_DATA_HOME}/pnpm` : mac ? `${home}/Library/pnpm` : `${home}/.local/share/pnpm`);
  const stores = [`${pnpm}/store`];
  // pnpm keeps the packages on the disk of the project. On another disk that is a folder at its top.
  for (let folder = path.dirname(root); ; folder = path.dirname(folder)) {
    stores.push(path.join(folder, ".pnpm-store"));
    if (folder === path.dirname(folder)) break;
  }
  return [
    ...stores.map((folder) => ({ folder, words: "Packages that pnpm downloaded" })),
    { folder: env.XDG_CACHE_HOME ? `${caches}/pnpm` : mac ? `${home}/Library/Caches/pnpm` : `${caches}/pnpm`, words: "pnpm's cache" },
    { folder: env.UV_CACHE_DIR || `${caches}/uv`, words: "Packages that uv downloaded" },
    { folder: `${caches}/whisper`, words: "The model that times lyrics" },
    { folder: env.TORCH_HOME || `${caches}/torch`, words: "The models of demucs, which splits songs into parts" },
  ];
}

export interface UninstallFacts {
  platform: string;
  home: string;
  root: string;
  dataDir: string;
  engineDir: string;
  /** Downloads of other programs. Those that exist are named. */
  caches: CacheFolder[];
  /** What was there before and is gone now, in words. */
  removed: string[];
  exists(target: string): boolean;
  bytes(target: string): number | null;
  /** False for a folder that uninstall itself would refuse, such as Documents. It is never in the line to type. */
  mayDelete(target: string): boolean;
}

function isInside(folder: string, target: string): boolean {
  const rel = path.relative(folder, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const listed = (parts: string[]) =>
  parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;

export function uninstallReport(facts: UninstallFacts): string {
  const { home, root, dataDir, engineDir, exists } = facts;
  const mac = facts.platform === "darwin";
  const there = (target: string) => `${target} (${sizeText(facts.bytes(target))})`;
  const kept = [
    { folder: dataDir, words: "your songs and the library" },
    { folder: engineDir, words: "the music engine and its models" },
  ].filter(({ folder }) => exists(folder));
  const inside = kept.filter(({ folder }) => isInside(root, folder));
  const elsewhere = kept.filter(({ folder }) => !isInside(root, folder));
  const settings = exists(`${root}/.env`) ? ["your settings (.env)"] : [];
  const tools = ["demucs", "basic-pitch"].filter((tool) => exists(`${home}/.local/share/uv/tools/${tool}`));

  const lines = [facts.removed.length > 0 ? "Removed:" : "Nothing was there to remove."];
  for (const what of facts.removed) lines.push(`  ${what}`);
  lines.push(`The Wavesmith folder stays: ${there(root)}, with ${listed(["the app", ...settings, ...inside.map((item) => item.words)])}`, "These stay too:");
  for (const { folder, words } of elsewhere) lines.push(`  ${words[0]!.toUpperCase()}${words.slice(1)}: ${there(folder)}`);
  if (tools.length > 0) {
    lines.push(`  ${tools.join(" and ")}, in ${home}/.local/share/uv/tools: setup installed ${tools.length > 1 ? "them" : "it"}, unless you had ${tools.length > 1 ? "them" : "it"} before`);
  }
  const caches = facts.caches.filter(({ folder }) => exists(folder) && !isInside(root, folder));
  for (const { folder, words } of caches) lines.push(`  ${words}: ${there(folder)}. Other projects may use ${words.startsWith("The model that") ? "it" : "them"}`);
  lines.push(
    mac
      ? "  Homebrew and the programs that came with it, such as Node and ffmpeg. Other programs may use them"
      : "  Programs from your system's package manager, such as git and ffmpeg. Other programs may use them",
  );

  const folders = [root, ...elsewhere.map((item) => item.folder)].filter(facts.mayDelete);
  const byHand = [root, ...elsewhere.map((item) => item.folder)].filter((folder) => !facts.mayDelete(folder));
  const steps: string[] = [];
  // On Linux the installer's own uv is gone by now, so there the files are named.
  const toolFiles = mac ? [] : tools.flatMap((tool) => [`${home}/.local/share/uv/tools/${tool}`, `${home}/.local/bin/${tool}`]);
  const targets = [...folders, ...toolFiles];
  if (targets.length > 0) steps.push(`rm -rf ${targets.map((target) => shellPath(target, home)).join(" ")}`);
  if (mac && tools.length > 0) steps.push(`uv tool uninstall ${tools.join(" ")}`);
  if (steps.length > 0) {
    const songsToo = exists(dataDir) && (folders.includes(dataDir) || (folders.includes(root) && isInside(root, dataDir)));
    const what = [
      ...(folders.includes(root) ? ["the Wavesmith folder"] : []),
      ...elsewhere.filter(({ folder }) => folders.includes(folder)).map(({ words }) => words),
      ...tools,
    ];
    lines.push(
      `This line removes ${listed(what)} for good${songsToo ? ". YOUR SONGS GO TOO" : ""}. Everything else named above stays:`,
      "",
      `  ${steps.join("; ")}`,
      "",
    );
  }
  for (const folder of byHand) lines.push(`${folder} is not in that line, because it may hold other things of yours.`);
  return `${lines.join("\n")}\n`;
}
