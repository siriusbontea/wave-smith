/**
 * cli/busy.ts — what would be lost when Wavesmith is stopped, and how the `wavesmith` command says it.
 * The one list for update, start and the installer (through `wavesmith status --json`), which ask
 * before they stop a copy. The page asks the app itself (lib/update/service.ts).
 */
import type { CliIo } from "./io.ts";
import { isOutdated } from "./running-copy.ts";
import type { SetupState } from "./setup-running.ts";

/** "setup-unsure": see setup-running.ts. "busy": it did not answer, so nobody knows. */
export type Busy = "song" | "setup" | "setup-unsure" | "download" | "busy";

type Look = Pick<CliIo, "songInProgress" | "downloadInProgress" | "runningApp" | "listenAddresses" | "modifiedAt" | "buildId" | "root" | "stateDir">;

/** Known to be of the build on the disk, also when it does not answer now: its record is newer than that build. */
async function isThisVersion(io: Look, port: number): Promise<boolean> {
  const app = await io.runningApp(port);
  if (app !== null && app !== "silent") return !isOutdated(app, io.buildId());
  const [built, noted] = [io.modifiedAt(`${io.root}/.next/BUILD_ID`), io.modifiedAt(`${io.stateDir}/wavesmith.pid`)];
  return built !== null && noted !== null && noted > built;
}

/**
 * What would be lost now. `port`: of the copy that would be stopped. A song is asked for first, because it is
 * the most likely. Without an answer the question is asked again. A copy of this version that still says nothing is
 * busy. An older one may not know the question, and is no reason to wait.
 */
export async function underWay(io: Look, port: number | null, setup: SetupState): Promise<Busy | null> {
  const asked = port !== null && io.listenAddresses(port).length > 0 ? port : null;
  const twice = async (ask: () => Promise<boolean | null>) => (await ask()) ?? (await ask());
  if (asked !== null) {
    const song = await twice(() => io.songInProgress(asked));
    if (song) return "song";
    if (song === null && (await isThisVersion(io, asked))) return "busy";
  }
  if (setup !== "no") return setup === "running" ? "setup" : "setup-unsure";
  if (asked === null) return null;
  const download = await twice(() => io.downloadInProgress(asked));
  if (download) return "download";
  return download === null && (await isThisVersion(io, asked)) ? "busy" : null;
}

const WORDS: Record<Exclude<Busy, "setup-unsure">, { now: string; then: string }> = {
  song: { now: "Wavesmith is making a song right now", then: "When the song is done, run" },
  setup: { now: "Wavesmith is being set up right now", then: "When the setup is done, run" },
  download: { now: "Wavesmith is downloading a model right now", then: "When the download is done, run" },
  busy: { now: "Wavesmith is busy and does not answer", then: "Wait a moment, then run" },
};

function unsure(installer: string): string {
  return (
    "An installation of Wavesmith began on this computer, and it is not certain that it has ended. So nothing was changed.\n" +
    `Fix: if it is no longer running, run the installer again: ${installer}\n`
  );
}

/** What `wavesmith update` says instead of updating. `installer`: the line that runs it. */
export function updateLater(busy: Busy, installer: string): string {
  if (busy === "setup-unsure") return unsure(installer);
  const { now, then } = WORDS[busy];
  return (
    `${now}, so it was not updated. Nothing was changed.\n${then}: wavesmith update\n` +
    (busy === "song" ? "To end it now, and lose that song: wavesmith stop, then: wavesmith update\n" : "") +
    (busy === "busy" ? "If it stays like this: wavesmith stop, then: wavesmith update\n" : "")
  );
}

/** Why an older copy is not restarted now. */
export function restartLater(busy: Busy, command: "start" | "open", installer: string): string {
  if (busy === "setup-unsure") return unsure(installer);
  const { now, then } = WORDS[busy];
  return (
    `Wavesmith has to be restarted, but ${now.replace("Wavesmith is", "it is")}, so it was left running.\n` +
    `${then}: wavesmith ${command}\n` +
    (busy === "song" ? "To end it now, and lose that song: wavesmith stop\n" : "")
  );
}
