/**
 * cli/update-names.ts — every way in which `wavesmith update` can answer or end, as a name that a program can read.
 *
 * The name is in `--json` and in update.json, beside the command's own words, which are for Terminal. Here is
 * what each name means for somebody who does not use Terminal, with the next step. The card in Settings
 * (lib/update/words.ts) and the menu bar app say it this way, so neither has to guess what a line of text is.
 * A new name without its words does not compile, and tests/update-names.test.ts walks through all of them.
 */
export const UPDATE_NAMES = [
  // Is there a newer version?
  "newer",
  "up-to-date",
  "unfinished-update",
  "unfinished-build",
  "unfinished-unsure",
  "no-answer",
  "no-answer-in-time",
  "cannot-no-git",
  "cannot-unreadable",
  "cannot-no-branch",
  "cannot-branch-gone",
  "cannot-own-commits",
  "cannot-changed-files",
  // Why no update began.
  "already-updating",
  "song",
  "setup",
  "setup-unsure",
  "download",
  "busy",
  "still-starting",
  "step-still-running",
  "unproven",
  "copy-by-hand",
  "copy-unsure",
  "copy-silent",
  "not-begun",
  "not-stopped",
  // How it went.
  "started",
  "updated",
  "updated-running",
  "restarted",
  "not-restarted",
  "went-back",
  "went-back-running",
  "went-back-parts-missing",
  "went-back-not-started",
  "going-back-failed",
  "put-back",
  "put-back-running",
] as const;
export type UpdateName = (typeof UPDATE_NAMES)[number];

/** The step that did not work. */
export const FAILED = {
  download: "The new version could not be downloaded.",
  packages: "The parts of the new version could not be installed.",
  library: "The song library could not be prepared for the new version.",
  build: "The new version could not be built.",
  start: "The new version did not start.",
} as const;
export type FailedStep = keyof typeof FAILED;

export interface Plain {
  says: string;
  /** What the person can do now, without Terminal. */
  next?: string;
  /** The same for the menu of the menu bar app, where it is another item. */
  menu?: string;
  /** The Guide shows how to run the installer. */
  installer?: boolean;
}

const INSTALL_ANEW = "To get newer versions, install Wavesmith again, into a new folder, and move your songs and settings there.";
const NOTHING_CHANGED = "so it was not updated. Nothing was changed.";
const TRY_AGAIN = "Wait a moment, then try again.";
const AGAIN_LATER = "Your songs are safe. You can try the update again.";

export const PLAIN: Record<UpdateName, Plain> = {
  newer: { says: "A newer version is available." },
  "up-to-date": { says: "Wavesmith is up to date." },
  "unfinished-update": { says: "The last update did not finish." },
  "unfinished-build": { says: "The last update did not finish. The new version is here, but it was not put together yet." },
  "unfinished-unsure": { says: "It is not certain that the last update finished." },
  "no-answer": { says: "Wavesmith could not ask whether there is a newer version.", next: "Check the internet connection, then try again." },
  "no-answer-in-time": { says: "Wavesmith asked whether there is a newer version, and got no answer in time.", next: "Check the internet connection, then try again." },
  "cannot-no-git": { says: "This copy can't update itself, because it was downloaded as a file and not put here by the installer. It still works as it is.", next: INSTALL_ANEW },
  "cannot-unreadable": { says: "This copy can't update itself, because the list of its versions can't be read. It still works as it is.", next: INSTALL_ANEW },
  "cannot-no-branch": { says: "This copy can't update itself, because it was set to stay at one version. It still works as it is.", next: INSTALL_ANEW },
  "cannot-branch-gone": { says: "This copy can't update itself, because the place it came from no longer has the edition that is installed here. It still works as it is.", next: INSTALL_ANEW },
  "cannot-own-commits": { says: "This copy can't update itself, because Wavesmith itself was changed on this computer. The changes stay as they are.", next: INSTALL_ANEW },
  "cannot-changed-files": {
    says: "This copy can't update itself, because files of Wavesmith were changed on this computer, and the newest version changes them too. Your changes were left alone.",
    next: "The closed line below says which files, and how to set them aside.",
    menu: "To see which files, choose Open Wavesmith in this menu, then Settings, and check for updates there.",
  },
  "already-updating": { says: "Wavesmith is being updated already.", next: "It ends by itself." },
  song: { says: `Wavesmith was making a song, ${NOTHING_CHANGED}`, next: "When the song is done, try again." },
  setup: { says: `Wavesmith was being set up, ${NOTHING_CHANGED}`, next: "When the setup is done, try again." },
  "setup-unsure": {
    says: "An installation of Wavesmith began on this computer, and it is not certain that it has ended. So nothing was changed.",
    next: "If it is no longer running, run the installer again.",
    installer: true,
  },
  download: { says: `Wavesmith was downloading a model, ${NOTHING_CHANGED}`, next: "When the download is done, try again." },
  busy: {
    says: `Wavesmith was busy and did not answer, ${NOTHING_CHANGED}`,
    next: TRY_AGAIN,
    menu: `${TRY_AGAIN} If it stays like this, choose Stop in this menu, then Start.`,
  },
  "still-starting": { says: `Wavesmith was still starting, ${NOTHING_CHANGED}`, next: TRY_AGAIN },
  "step-still-running": { says: "The last update was ended in the middle, and a part of it is still at work. So nothing was changed.", next: "Wait a few minutes, then try again." },
  unproven: {
    says: "Another Wavesmith may still be running, and it is not certain that it is this one. So nothing was changed.",
    next: "If you started one yourself, end it where you started it, then try again.",
  },
  "copy-by-hand": {
    says: `The Wavesmith that is running was started another way than usual, ${NOTHING_CHANGED}`,
    next: "End it where you started it, then try again.",
  },
  "copy-unsure": {
    says: "A Wavesmith is running, and it is not certain that it is this one. So nothing was changed.",
    next: "End it where you started it, then try again.",
  },
  "copy-silent": {
    says: "A program is running in Wavesmith's place and does not answer. It may be a Wavesmith that is busy or still starting. So nothing was changed.",
    next: TRY_AGAIN,
  },
  "not-begun": { says: "The update could not be started, so nothing was changed.", next: "Try again." },
  "not-stopped": { says: `Wavesmith could not be stopped, ${NOTHING_CHANGED}`, next: TRY_AGAIN },
  started: { says: "The update has started.", next: "It ends by itself." },
  updated: { says: "Wavesmith is updated.", menu: "To start it, choose Start in this menu." },
  "updated-running": { says: "Wavesmith is updated, and it is running again." },
  restarted: { says: "Wavesmith is up to date. An older one was still running, so it was started again." },
  "not-restarted": {
    says: "Wavesmith is up to date, but an older one was still running and could not be started again.",
    next: "Start Wavesmith from its menu bar app. If that does not work, run the installer again.",
    menu: "Choose Start in this menu. If that does not work, run the installer again.",
    installer: true,
  },
  "went-back": { says: "Wavesmith is as it was before.", next: AGAIN_LATER },
  "went-back-running": { says: "Wavesmith is as it was before, and it is running again.", next: AGAIN_LATER },
  "went-back-parts-missing": {
    says: "The version from before is in place again, but some of its parts are missing. Your songs are safe.",
    next: "Run the installer again. It puts back what is missing.",
    installer: true,
  },
  "went-back-not-started": {
    says: "The version from before is in place again, but it did not start. Your songs are safe.",
    next: "Start Wavesmith from its menu bar app. If that does not work, run the installer again.",
    menu: "Choose Start in this menu. If that does not work, run the installer again.",
    installer: true,
  },
  "going-back-failed": {
    says: "The version from before could not be put back either. Your songs are safe.",
    next: "Run the installer again. It puts Wavesmith in order.",
    installer: true,
  },
  "put-back": { says: "The last update was ended in the middle. Wavesmith is as it was before.", next: AGAIN_LATER },
  "put-back-running": { says: "The last update was ended in the middle. Wavesmith is as it was before, and it is running again.", next: AGAIN_LATER },
};

/** What it means, with the step that did not work before it. */
export function saysOf(name: UpdateName, failed: FailedStep | null): string {
  return `${failed ? `The update did not work. ${FAILED[failed]} ` : ""}${PLAIN[name].says}`;
}

/** For an alert of the menu bar app. */
export function menuText(name: UpdateName, failed: FailedStep | null = null): string {
  const { next, menu = next } = PLAIN[name];
  return [saysOf(name, failed), menu].filter(Boolean).join("\n");
}
