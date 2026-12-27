/**
 * cli/start-program.ts — child_process.spawn and spawnSync for a program whose path is worked
 * out while the app runs.
 *
 * The bundler reads a direct spawn(path) as "this file is part of the app". When
 * it cannot tell which file, it lists the whole project, engine/ included. Here
 * the path is only an argument, so there is nothing for it to follow. A
 * turbopackIgnore comment has no effect on spawn (Next 16.2.9).
 */
import { spawn, spawnSync } from "node:child_process";

export const startProgram = ((file: string, args: readonly string[], options: object) =>
  spawn(file, args, options)) as typeof spawn;

export const runProgram = ((file: string, args: readonly string[], options: object) =>
  spawnSync(file, args, options)) as typeof spawnSync;
