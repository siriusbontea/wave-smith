/**
 * lib/update/words.ts — what the Updates card says about an update.
 *
 * The `wavesmith` command gives every answer and every end of an update a name (cli/update-names.ts). The card
 * says what that name means, with the next step a person can take in the app or the menu bar. The command's
 * own text can have lines to type in it, so it is only shown behind a closed line that says what it is.
 */
import { FAILED, PLAIN, UPDATE_NAMES, type Plain, type FailedStep, type UpdateName } from "@/cli/update-names";
import type { AnswerStatus, BlockedName, UpdateView } from "@/lib/update/view";

export interface Said {
  /** In plain view. */
  plain: string[];
  /** The way on is the installer, which the Guide explains. */
  installer: boolean;
  /** What the command printed, line by line. */
  command: string[];
}

type Status = AnswerStatus | NonNullable<UpdateView["outcome"]>["status"] | "refused";

/** For a name that is not on the list, as one from another version of the command. */
const GENERAL: Record<Status, Plain> = {
  current: PLAIN["up-to-date"],
  newer: PLAIN.newer,
  unfinished: PLAIN["unfinished-update"],
  cannot: { says: "This copy can't update itself at the moment. It still works as it is." },
  "no-answer": PLAIN["no-answer"],
  updated: PLAIN.updated,
  "went-back": { says: "The update did not work. The version from before is in place again.", next: "You can try the update again." },
  failed: { says: "The update did not work.", next: "Try again. If that does not help, run the installer again.", installer: true },
  refused: { says: "The update did not begin.", next: "Wait a moment, then try again." },
  "cut-short": { says: "The last update ended before it was done. Your songs are safe.", next: "You can check for updates again." },
};

export const isKnown = (name: string | null): name is UpdateName => (UPDATE_NAMES as readonly (string | null)[]).includes(name);

export function sentence({ status, name, message, failed = null }: { status: Status; name: string | null; message: string; failed?: FailedStep | null }): Said {
  const { says, next, installer = false }: Plain = isKnown(name) ? PLAIN[name] : GENERAL[status];
  return {
    plain: [`${failed && isKnown(name) ? `The update did not work. ${FAILED[failed]} ` : ""}${says}`, ...(next ? [next] : [])],
    installer,
    command: message.split("\n").map((line) => line.trim()).filter(Boolean),
  };
}

/** Beside the button that is off. */
export const BLOCKED: Record<BlockedName, { says: string; installer?: true; type?: string }> = {
  "another-way": {
    says: "This Wavesmith was started another way than usual, so it can't start itself again. Update it where you started it.",
    type: "Stop it there, type wavesmith update in Terminal, then start it again as you did before.",
  },
  "already-updating": { says: "Wavesmith is being updated already." },
  song: { says: "Wavesmith is making a song right now. When the song is done, you can update." },
  setup: { says: "Wavesmith is being set up right now. When the setup is done, you can update." },
  "setup-unsure": {
    says: "An installation of Wavesmith began on this computer, and it is not certain that it has ended. If it is no longer running, run the installer again.",
    installer: true,
  },
  download: { says: "Wavesmith is downloading a model right now. When the download is done, you can update." },
};

/** Why a click started nothing. */
export function refusalWords({ name, message }: { name: string; message: string }): Said {
  if (name !== "another-way") return sentence({ status: "refused", name, message });
  const { says, type = "" } = BLOCKED[name];
  return { plain: [says], installer: false, command: [type] };
}

/** When something was: "today at 14:05", "yesterday at 14:05", "3 days ago". */
export function whenAsked(at: number, now: number): string {
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days > 1) return `${days} days ago`;
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${days === 1 ? "yesterday" : "today"} at ${time}`;
}

/** The last answer. One that is old tells what was, and not what is. */
export function answerWords(answer: NonNullable<UpdateView["answer"]>, now: number): Said & { strong: string | null; when: string } {
  const when = whenAsked(answer.at, now);
  const said = sentence(answer);
  if (answer.status === "current") {
    const plain = answer.old ? `When it was last checked, ${when}, Wavesmith was up to date. Check again to know about now.` : `Checked ${when}.`;
    return { plain: [plain], installer: false, command: [], strong: answer.old ? null : "Wavesmith is up to date.", when };
  }
  if (answer.old && answer.status === "no-answer") return { ...said, plain: [`The last check, ${when}, did not get through.`], strong: null, when };
  return { ...said, plain: [...said.plain, `Checked ${when}.`], strong: null, when };
}
