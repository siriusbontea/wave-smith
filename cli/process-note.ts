/**
 * cli/process-note.ts — for the shell scripts: a process, and when it started, as one line of JSON.
 * scripts/install.sh and scripts/setup.sh put it into setup-progress.json, so that a setup whose
 * process is gone is not taken for one that is under way (setup-running.ts).
 *
 *   node cli/process-note.ts <process id>
 */
import { readProcessIdentity } from "./identity.ts";

const pid = Number(process.argv[2]);
const startedAt = readProcessIdentity(pid)?.startedAt;
process.stdout.write(`${JSON.stringify(startedAt ? { pid, startedAt } : null)}\n`);
