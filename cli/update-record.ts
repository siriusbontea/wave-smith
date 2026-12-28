/**
 * cli/update-record.ts — the note that `wavesmith update` leaves in the state folder:
 * how far it is, and how it went. The command writes it, and the app may read it.
 */
import path from "node:path";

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
  /** What was said at the end. Empty while it runs. */
  message: string;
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
      message: text(value.message) ?? "",
    };
  } catch {
    return null;
  }
}
