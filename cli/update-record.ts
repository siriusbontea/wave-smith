/**
 * cli/update-record.ts — the note that `wavesmith update` leaves in the state folder:
 * how far it is, and how it went. The command writes it, and the app may read it.
 */
import path from "node:path";
import { FAILED, type FailedStep, type UpdateName } from "./update-names.ts";

export const UPDATE_STEPS = ["download", "packages", "library", "build", "start", "menu-bar", "going-back"] as const;
export type UpdateStep = (typeof UPDATE_STEPS)[number];

export interface UpdateRecord {
  /** ISO times. finishedAt is null while it runs, and stays so when it was cut short. */
  startedAt: string;
  finishedAt: string | null;
  /** Commits. `to` is null until it is known. */
  from: string | null;
  to: string | null;
  /** "went-back": it did not work, and the version before is in place again. */
  status: "running" | "updated" | "went-back" | "failed";
  step: UpdateStep | null;
  /** How it ended, for a program (update-names.ts). Null while it runs. One from another version may not be on that list. */
  name: UpdateName | (string & {}) | null;
  /** The step that did not work. */
  failed: FailedStep | null;
  /** What was said at the end, for Terminal. Empty while it runs. */
  message: string;
  /** When it did not work: the last lines that the failed step printed. */
  log: string[];
}

export function updateRecordPath(stateDir: string): string {
  return path.join(stateDir, "update.json");
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

/** Null when there is none, or when it can't be read. */
export function readUpdateRecord(raw: string | null): UpdateRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const status = (["running", "updated", "went-back", "failed"] as const).find((name) => name === value.status);
    const startedAt = text(value.startedAt);
    if (!status || !startedAt) return null;
    return {
      startedAt,
      finishedAt: text(value.finishedAt),
      from: text(value.from),
      to: text(value.to),
      status,
      step: UPDATE_STEPS.find((name) => name === value.step) ?? null,
      name: text(value.name),
      failed: (Object.keys(FAILED) as FailedStep[]).find((step) => step === value.failed) ?? null,
      message: text(value.message) ?? "",
      log: Array.isArray(value.log) ? value.log.filter((line) => typeof line === "string") : [],
    };
  } catch {
    return null;
  }
}
