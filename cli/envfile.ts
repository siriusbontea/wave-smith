/**
 * cli/envfile.ts — reads the settings files the way the app does.
 * The app uses Next's loader, which this command cannot rely on being there. So this
 * is the same reading: the same line pattern, the same $NAME expansion, the same files
 * in the same order. tests/wavesmith-cli.test.ts compares it with Next's own on one table.
 * Values stay in memory. They are not written into the LaunchAgent.
 */

import path from "node:path";

/** One file, or several with the one that wins first. */
export type EnvText = string | null | readonly string[];

type Env = Record<string, string>;

const LINE =
  /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

function parse(text: string): Env {
  const out: Env = {};
  for (const match of text.replace(/\r\n?/g, "\n").matchAll(LINE)) {
    const key = match[1];
    if (!key) continue;
    const raw = (match[2] ?? "").trim();
    let value = raw.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
    if (raw.startsWith('"')) value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    out[key] = value;
  }
  return out;
}

/** $NAME, ${NAME} and ${NAME:-other}, from the last one to the first. A backslash keeps the $. */
function interpolate(value: string, env: Env, parsed: Env): string {
  const last = [...value.matchAll(/(?!(?<=\\))\$/g)].at(-1)?.index;
  if (last === undefined) return value;
  const match = /((?!(?<=\\))\${?([\w]+)(?::-([^}\\]*))?}?)/.exec(value.slice(last));
  if (!match) return value;
  const [, whole = "", name = "", other] = match;
  return interpolate(value.replace(whole, env[name] || other || parsed[name] || ""), env, parsed);
}

/** What the app has in its environment. A variable that is already set wins, also an empty one, as in Next. */
export function loadEnv(text: EnvText, base: Record<string, string | undefined>): Env {
  const env: Env = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value;
  for (const file of typeof text === "string" ? [text] : (text ?? [])) {
    const parsed = parse(file);
    try {
      for (const key of Object.keys(parsed)) {
        parsed[key] = interpolate(env[key] ?? parsed[key] ?? "", env, parsed).replace(/\\\$/g, "$");
      }
    } catch {
      // A name that stands for itself never ends. Next leaves that whole file out too.
      continue;
    }
    Object.assign(env, parsed);
  }
  return env;
}

export function loadEnvFile(text: string): Record<string, string> {
  return loadEnv(text, {});
}

/** The files the app reads, in the order in which they win. */
export function readEnvFiles(root: string, read: (file: string) => string | null, mode = "production"): string[] {
  return [`.env.${mode}.local`, ".env.local", `.env.${mode}`, ".env"]
    .map((name) => read(path.join(root, name)))
    .filter((text) => text !== null);
}

/** Child processes see the settings. HOSTNAME is forced to loopback. Callers must not print this. */
export function childEnv(text: EnvText, base: Record<string, string | undefined>): Record<string, string> {
  return { ...loadEnv(text, base), HOSTNAME: "127.0.0.1" };
}

export const FOLDER_DEFAULTS = { DATA_DIR: "data", ENGINE_DIR: "engine/ACE-Step-1.5" } as const;

/**
 * A folder that a shell and the app would look for in different places. The songs must
 * have one place, so nothing works with such a value. Null when all is well.
 */
export function folderProblem(env: Record<string, string | undefined>): string | null {
  for (const key of Object.keys(FOLDER_DEFAULTS) as (keyof typeof FOLDER_DEFAULTS)[]) {
    const value = env[key] ?? "";
    if (!value.startsWith("~") && !value.includes("$")) continue;
    return (
      `${key} is ${value}, and Wavesmith can't use ~ or a $ sign in the name of that folder.\n` +
      `Fix: write the whole path, from the first /, for ${key} in the file .env in Wavesmith's folder.`
    );
  }
  return null;
}
