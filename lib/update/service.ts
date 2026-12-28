/**
 * lib/update/service.ts — updating from the app: ask, start, and how it stands. Server only.
 *
 * It runs the `wavesmith` command (command.ts) and reads the note that an update leaves
 * (cli/update-record.ts). What was answered last is kept in the settings table, under names that a
 * paired phone is not shown. Nothing here asks by itself: see daily.ts.
 */
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { getSetting, setSetting } from "@/lib/settings/queries";
import { downloadView } from "@/lib/setup/downloads";
import { runningBuild } from "@/lib/setup/running-build";
import { readSetupState } from "@/lib/setup/status";
import { runWavesmith, type RunCommand } from "@/lib/update/command";
import { lastUpdate, runningVersion, updateLeftOpen, updatePlace } from "@/lib/update/copy";
import type { BlockedName, UpdateView } from "@/lib/update/view";

/** Settings with this prefix are for the computer only (app/api/settings). */
export const UPDATE_SETTING_PREFIX = "update_";
const ANSWER = `${UPDATE_SETTING_PREFIX}answer`;
const ASKED_AT = `${UPDATE_SETTING_PREFIX}asked_at`;
/** "1" when the last question got no answer. */
const UNANSWERED = `${UPDATE_SETTING_PREFIX}unanswered`;
const DAILY = `${UPDATE_SETTING_PREFIX}daily`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A computer that has just woken up can be without a connection. So at most four tries in a day. */
const RETRY_MS = 6 * 60 * 60 * 1000;

const Version = z.object({ commit: z.string(), date: z.string().nullable() }).nullable();
/** What `wavesmith update --check --json` prints. */
const Printed = z.object({
  status: z.enum(["current", "newer", "unfinished", "cannot", "no-answer"]),
  /** None from a command, or in a kept answer, from before there were names. */
  name: z.string().nullable().default(null),
  latest: Version,
  message: z.string(),
});
const Saved = Printed.extend({ at: z.number() });
type Saved = z.infer<typeof Saved>;

/** On globalThis: Next loads the routes and instrumentation.ts as separate copies of a module. */
interface State {
  asking: Promise<Saved> | null;
  /** An update that was started here. `left`: when the command had decided and gone on by itself. */
  start: { at: number; left: number | null } | null;
}
const state = ((globalThis as unknown as { __wavesmithUpdate?: State }).__wavesmithUpdate ??= { asking: null, start: null });

/** From there until it holds its lock, which took less than a second. */
const START_GRACE_MS = 30_000;

function parsed(text: string | null): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** The line for a program, whatever else was printed. */
const jsonLine = (text: string) => text.split("\n").findLast((line) => line.startsWith("{")) ?? null;

/** The last answer, unless it is about a version that has been installed since. */
function lastAnswer(record = lastUpdate().record): Saved | null {
  const answer = Saved.safeParse(parsed(getSetting(ANSWER))).data;
  if (!answer) return null;
  if (record?.status === "updated" && Date.parse(record.startedAt) > answer.at) return null;
  if (answer.status === "newer" && answer.latest && answer.latest.commit === runningVersion().commit) return null;
  return answer;
}

/** Whether it is time for the daily question. A day counts from the last question, whoever asked it. */
export function questionIsDue(now: number): boolean {
  const last = Number(getSetting(ASKED_AT)) || null;
  // A time in the future is from a clock that was wrong.
  if (last === null || last > now) return true;
  return now - last >= (getSetting(UNANSWERED) === "1" ? RETRY_MS : DAY_MS);
}

/** When this process began. An answer from before that can be about another version. */
const beganAt = () => Date.now() - process.uptime() * 1000;

async function ask(run: RunCommand, byItself: boolean): Promise<Saved> {
  // Before the question, so that one that fails is not asked again right away.
  setSetting(ASKED_AT, String(Date.now()));
  setSetting(UNANSWERED, "0");
  const said = await run(["update", "--check", "--json"]);
  const printed = Printed.safeParse(parsed(jsonLine(said.stdout))).data ?? {
    status: "no-answer" as const,
    name: said.code === null ? "no-answer-in-time" : "no-answer",
    latest: null,
    message:
      said.code === null
        ? "Wavesmith could not ask whether there is a newer version. It took too long."
        : `Wavesmith could not ask whether there is a newer version.\n${said.stderr.trim() || "Fix: open Terminal and type: wavesmith update --check"}`,
  };
  const answer = { ...printed, at: Date.now() };
  if (answer.status === "no-answer") {
    setSetting(UNANSWERED, "1");
    // Nobody asked, so nobody is told. What is known stays.
    if (byItself) return answer;
  }
  setSetting(ANSWER, JSON.stringify(answer));
  return answer;
}

/** One question at a time. A second click waits for the same answer. */
export function checkForUpdates({ run = runWavesmith, byItself = false }: { run?: RunCommand; byItself?: boolean } = {}): Promise<Saved> {
  state.asking ??= ask(run, byItself).finally(() => {
    state.asking = null;
  });
  return state.asking;
}

/** An update that runs, also one from Terminal or the menu bar, or one that was started here just now. */
function underWay({ record, running } = lastUpdate()): UpdateView["running"] {
  const { start } = state;
  if (running) {
    state.start = null;
    return record?.status === "running"
      ? { startedAt: record.startedAt, step: record.step }
      : // Its note comes a moment later. A time from here could be after the one in the note.
        { startedAt: start ? new Date(start.at).toISOString() : null, step: null };
  }
  if (!start) return null;
  const noted = record !== null && Date.parse(record.startedAt) >= start.at;
  if (start.left === null || (!noted && Date.now() - start.left < START_GRACE_MS)) return { startedAt: new Date(start.at).toISOString(), step: null };
  state.start = null;
  return null;
}

export const updateUnderWay = () => underWay() !== null;

const startedAnotherWay = () => process.env.WAVESMITH_STARTED_WITH === undefined;

const downloading = () => downloadView()?.state === "running";

/** What the command would refuse, so that the button says it before anybody clicks. The command decides (cli/update.ts). */
function blocked(): BlockedName | null {
  if (startedAnotherWay()) return "another-way";
  const song = db.select({ id: schema.jobs.id }).from(schema.jobs).where(inArray(schema.jobs.status, ["queued", "running"])).limit(1).get();
  if (song) return "song";
  const setup = readSetupState(env.dataDir);
  if (setup !== "no") return setup === "running" ? "setup" : "setup-unsure";
  return downloading() ? "download" : null;
}

/** What `wavesmith update --json` prints at the end. */
const Ended = z.object({ name: z.string(), message: z.string() });
export type Refusal = z.infer<typeof Ended>;

/** Null when the update was started. Else why not. */
export async function startUpdate(run: RunCommand = runWavesmith): Promise<Refusal | null> {
  if (updateUnderWay()) return { name: "already-updating", message: "" };
  if (startedAnotherWay()) return { name: "another-way", message: "" };
  // Before the command answers, so that a second click finds it.
  const start: NonNullable<State["start"]> = { at: Date.now(), left: null };
  state.start = start;
  const said = await run(["update", "--background", "--no-open", "--json"]);
  start.left = Date.now();
  if (said.code === 0) return null;
  if (state.start === start) state.start = null;
  return Ended.safeParse(parsed(jsonLine(said.stdout))).data ?? { name: "not-begun", message: said.stderr.trim() || "The update could not be started.\nFix: open Terminal and type: wavesmith update" };
}

export function dailyIsOn(): boolean {
  return getSetting(DAILY) === "1";
}

export function setDaily(on: boolean): void {
  setSetting(DAILY, on ? "1" : "0");
}

/** Demo mode asks nobody else by itself. A folder or a server on this computer is not somebody else. */
export function dailyBlocked(): string | null {
  const place = updatePlace();
  if (!place) return "This copy has no place to ask.";
  return env.MOCK_ENGINE && !place.local ? "Demo mode never asks by itself." : null;
}

export function describeUpdate(): UpdateView {
  const last = lastUpdate();
  const running = underWay(last);
  const answer = lastAnswer(last.record);
  const { record } = last;
  // One that was ended before its first step has changed nothing.
  const ended = running || (record?.status === "running" && record.step === null) ? null : record;
  return {
    build: runningBuild(),
    version: runningVersion(),
    place: updatePlace(),
    answer: answer && {
      at: answer.at,
      status: answer.status,
      name: answer.name,
      date: answer.latest?.date ?? null,
      message: answer.message,
      old: answer.at < beganAt() || Date.now() - answer.at > DAY_MS,
    },
    checking: state.asking !== null,
    unfinished: running ? null : updateLeftOpen(),
    running,
    outcome: ended && {
      startedAt: ended.startedAt,
      finishedAt: ended.finishedAt,
      status: ended.status === "running" ? "cut-short" : ended.status,
      name: ended.name,
      failed: ended.failed,
      message: ended.message,
      log: ended.log,
    },
    blocked: running ? "already-updating" : blocked(),
    downloading: downloading(),
    daily: { on: dailyIsOn(), blocked: dailyBlocked() },
  };
}

export interface UpdateNotice {
  /** What the mark on Settings is about. */
  mark: "newer" | "unfinished" | null;
  running: boolean;
}

/** For every page, through /api/health: the mark on Settings, and the line while Wavesmith is away. */
export function updateNotice(): UpdateNotice {
  const last = lastUpdate();
  const running = underWay(last) !== null;
  const status = lastAnswer(last.record)?.status;
  return { mark: !running && (status === "newer" || status === "unfinished") ? status : null, running };
}
