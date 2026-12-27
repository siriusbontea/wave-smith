/**
 * cli/env-shell.ts — the settings files for the shell scripts, read like the app reads them.
 *
 *   node cli/env-shell.ts <development|production> <Wavesmith's folder>             export lines for eval
 *   node cli/env-shell.ts <development|production> <Wavesmith's folder> DATA_DIR    that folder, as a whole path
 *
 * Ends with 2 and a plain message when a folder is written in a way that has two meanings.
 */

import fs from "node:fs";
import path from "node:path";
import { FOLDER_DEFAULTS, folderProblem, loadEnv, readEnvFiles } from "./envfile.ts";

const [mode = "production", root = ".", key] = process.argv.slice(2);
const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
const env = loadEnv(readEnvFiles(root, read, mode), process.env);
const problem = folderProblem(env);
if (problem) {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 2;
} else if (key === "DATA_DIR" || key === "ENGINE_DIR") {
  process.stdout.write(`${path.resolve(root, env[key] || FOLDER_DEFAULTS[key])}\n`);
} else {
  for (const [name, value] of Object.entries(env)) {
    if (value === process.env[name] || !/^[A-Za-z_]\w*$/.test(name)) continue;
    process.stdout.write(`export ${name}='${value.replaceAll("'", "'\\''")}'\n`);
  }
}
