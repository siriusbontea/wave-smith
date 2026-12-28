/** lib/update/view.ts — what GET /api/update answers. Types only, for the server and the page. */
import type { Unfinished } from "@/cli/built-from";
import type { Busy } from "@/cli/busy";
import type { FailedStep } from "@/cli/update-names";
import type { UpdateStep } from "@/cli/update-record";

export type AnswerStatus = "current" | "newer" | "unfinished" | "cannot" | "no-answer";

/** Why the button is off. "another-way": nothing would start this app again, and the command can't know that. */
export type BlockedName = Exclude<Busy, "busy"> | "another-way" | "already-updating";

/** A `name` is one of cli/update-names.ts, or of a command that this app does not know. `message` is the command's own text. */
export interface UpdateView {
  /** The build that answers. Null in development. */
  build: string | null;
  version: { number: string; date: string | null; commit: string | null };
  /** The site that is asked. Null when this copy has none. No name: its address does not say for certain. `local`: on this computer. */
  place: { name: string | null; local: boolean } | null;
  /** The last answer. Null when nobody asked, or when it is about a version from before. */
  answer: {
    at: number;
    status: AnswerStatus;
    name: string | null;
    date: string | null;
    message: string;
    /** More than a day ago, or before this Wavesmith was started. Then it tells what was. */
    old: boolean;
  } | null;
  checking: boolean;
  /** Said without asking anybody: the files here are newer than what runs. */
  unfinished: Unfinished | null;
  /** No time: the update has only just begun, and has not said when. */
  running: { startedAt: string | null; step: UpdateStep | null } | null;
  /** How the last one went. "cut-short": it ended without saying how. */
  outcome: {
    startedAt: string;
    finishedAt: string | null;
    status: "updated" | "went-back" | "failed" | "cut-short";
    name: string | null;
    /** The step that did not work. */
    failed: FailedStep | null;
    message: string;
    /** The last lines that the failed step printed. */
    log: string[];
  } | null;
  /** Why an update can't be started from the page now. Null when it can. */
  blocked: BlockedName | null;
  /** For the command, which can't see it (cli/update.ts). */
  downloading: boolean;
  daily: { on: boolean; blocked: string | null };
}
