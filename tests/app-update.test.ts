/**
 * Updating from the app: the three routes, what is said about an update, and the daily question.
 * A stand-in takes the place of the wavesmith command, so nothing is updated and nobody is asked.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readProcessIdentity } from "@/cli/identity";
import { updateLockDir } from "@/cli/lock";
import { updateRecordPath, type UpdateRecord } from "@/cli/update-record";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { GATEWAY_SECRET_HEADER, PEER_HEADER, WAVESMITH_REQUEST_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";
import { setSetting } from "@/lib/settings/queries";
import type { CommandAnswer } from "@/lib/update/command";
import type { UpdateView } from "@/lib/update/view";
import { answerWords, whenAsked } from "@/lib/update/words";

const command = vi.hoisted(() => ({ run: vi.fn<(args: string[]) => Promise<CommandAnswer>>() }));
vi.mock("@/lib/update/command", async (original) => ({ ...(await original<object>()), runWavesmith: (args: string[]) => command.run(args) }));

/** Not the folder that the tests run in, which can be on any branch. */
const copy = vi.hoisted(() => ({ place: { name: "github.com", local: false } as { name: string | null; local: boolean } | null, open: null as UpdateView["unfinished"] }));
vi.mock("@/lib/update/copy", async (original) => ({
  ...(await original<object>()),
  runningVersion: () => ({ number: "0.1.0", date: "2026-12-01", commit: "a".repeat(40) }),
  updatePlace: () => copy.place,
  updateLeftOpen: () => copy.open,
}));

const { GET } = await import("@/app/api/update/route");
const check = (await import("@/app/api/update/check/route")).POST;
const start = (await import("@/app/api/update/start/route")).POST;
const settings = await import("@/app/api/settings/route");
const health = (await import("@/app/api/health/route")).GET;
const { askIfDue } = await import("@/lib/update/daily");
const service = await import("@/lib/update/service");
const { commandEnv } = await import("@/lib/update/command");

const HOUR = 60 * 60 * 1000;
const LATER = "b".repeat(40);
const said = (stdout: string, code: number | null = 0, stderr = ""): CommandAnswer => ({ code, stdout, stderr });
const answers = (status: string, message = "", latest: object | null = { commit: LATER, date: "2026-12-27" }, name = status) =>
  said(`${JSON.stringify({ status, name, current: null, latest, message })}\n`, status === "no-answer" ? 1 : 0);

/** As after a start of the app. */
const forget = () => Object.assign((globalThis as unknown as { __wavesmithUpdate: object }).__wavesmithUpdate, { asking: null, start: null });

let state = "";
beforeEach(() => {
  state = fs.mkdtempSync(path.join(os.tmpdir(), "ws-app-update-"));
  vi.stubEnv("WAVESMITH_STATE_DIR", state);
  vi.stubEnv("WAVESMITH_STARTED_WITH", "PATH,HOME");
  forget();
  command.run.mockReset().mockResolvedValue(answers("current", "Wavesmith is up to date."));
  db.delete(schema.settings).run();
  db.delete(schema.jobs).run();
});
afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(copy, { place: { name: "github.com", local: false }, open: null });
  fs.rmSync(state, { recursive: true, force: true });
  fs.rmSync(path.join(env.dataDir, "setup-progress.json"), { force: true });
});

function request(url: string, { from = "mac", method = "POST", body = "{}" }: { from?: "mac" | "phone"; method?: string; body?: string } = {}) {
  const headers = new Headers({ host: "127.0.0.1:3000", [PEER_HEADER]: from === "mac" ? "127.0.0.1" : "100.64.0.8" });
  if (from === "phone") headers.set(GATEWAY_SECRET_HEADER, gatewaySecret());
  if (method !== "GET") {
    headers.set("origin", "http://127.0.0.1:3000");
    headers.set("content-type", "application/json");
    headers.set(WAVESMITH_REQUEST_HEADER, "1");
  }
  return new Request(`http://127.0.0.1:3000${url}`, { method, headers, ...(method === "GET" ? {} : { body }) });
}

const view = async () => (await (await GET(request("/api/update", { method: "GET" }))).json()) as UpdateView;
const startIt = () => start(request("/api/update/start"));
const checkIt = () => check(request("/api/update/check"));
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

function note(more: Partial<UpdateRecord> = {}) {
  const record: UpdateRecord = {
    startedAt: new Date().toISOString(), finishedAt: null, from: null, to: null, status: "running", step: "build", name: null, failed: null, message: "", log: [], ...more,
  };
  fs.writeFileSync(updateRecordPath(state), JSON.stringify(record));
}

const holders: { pid?: number | undefined }[] = [];
afterEach(() => {
  for (const { pid } of holders.splice(0)) if (pid) process.kill(pid, "SIGKILL");
});
/** The lock of an update that runs: its owner is a process with the command's name. */
async function lockHeld() {
  const program = path.join(state, "cli/main.ts");
  fs.mkdirSync(path.dirname(program));
  fs.writeFileSync(program, 'console.log("up"); setTimeout(() => {}, 60000);');
  const holder = spawn(process.execPath, [program], { stdio: ["ignore", "pipe", "ignore"] });
  holders.push(holder);
  await new Promise((resolve) => holder.stdout.once("data", resolve));
  const lock = updateLockDir(state);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, "owner"), JSON.stringify({ pid: holder.pid, startedAt: readProcessIdentity(holder.pid!)!.startedAt }));
}

describe("the update routes", () => {
  it("all three are refused from the phone, and a phone is told neither the version nor that there is a newer one", async () => {
    command.run.mockResolvedValue(answers("newer", "A newer version is available, from 2026-12-27.\nTo get it: wavesmith update"));
    await checkIt();
    await settings.PATCH(request("/api/settings", { method: "PATCH", body: '{"dailyUpdateCheck":true}' }));
    command.run.mockClear();
    const phone = { from: "phone" as const };
    for (const answer of [
      await GET(request("/api/update", { ...phone, method: "GET" })),
      await check(request("/api/update/check", phone)),
      await start(request("/api/update/start", phone)),
      await settings.PATCH(request("/api/settings", { ...phone, method: "PATCH", body: '{"dailyUpdateCheck":false}' })),
    ]) {
      expect(answer.status).toBe(403);
      expect(await answer.text()).not.toMatch(/\d\.\d\.\d|2026/);
    }
    expect(command.run).not.toHaveBeenCalled();
    const seen = async (from: "mac" | "phone") => ({
      health: (await (await health(request("/api/health", { from, method: "GET" }))).json()) as Record<string, unknown>,
      settings: await (await settings.GET(request("/api/settings", { from, method: "GET" }))).text(),
    });
    const mac = await seen("mac");
    expect(mac.health).toMatchObject({ update: { mark: "newer", running: false }, version: "0.1.0" });
    expect(mac.settings).toContain("update_answer");
    const other = await seen("phone");
    expect(other.health).toMatchObject({ update: null });
    expect(other.health).not.toHaveProperty("version");
    expect(other.settings).not.toContain("update_");
    // It is only told that Wavesmith is about to be away.
    await lockHeld();
    note();
    expect((await seen("phone")).health).toMatchObject({ update: { mark: null, running: true } });
  });

  it("an unknown field is refused, and nothing runs", async () => {
    for (const post of [check, start]) {
      for (const body of ['{"force":true}', "[]", "null", "no json"]) {
        expect((await post(request("/api/update/x", { body }))).status, body).toBe(400);
      }
    }
    expect((await settings.PATCH(request("/api/settings", { method: "PATCH", body: '{"dailyUpdateCheck":"yes"}' }))).status).toBe(400);
    expect(command.run).not.toHaveBeenCalled();
  });

  it("says what the command answered, and keeps it", async () => {
    expect(await view()).toMatchObject({ answer: null, checking: false, running: null, outcome: null, blocked: null, daily: { on: false } });
    expect(command.run).not.toHaveBeenCalled();
    for (const status of ["current", "newer", "unfinished", "cannot", "no-answer"]) {
      command.run.mockResolvedValue(answers(status, `about ${status}`));
      expect(await (await checkIt()).json()).toMatchObject({ answer: { status, name: status, date: "2026-12-27", message: `about ${status}` } });
      expect((await view()).answer).toMatchObject({ status });
    }
    expect(command.run.mock.calls.every(([args]) => args.join(" ") === "update --check --json")).toBe(true);
    // Words around the answer, no answer at all, and one that takes too long.
    command.run.mockResolvedValue({ ...answers("current"), stderr: "(node:1) Warning", stdout: `hello\n${answers("current").stdout}` });
    await checkIt();
    expect((await view()).answer?.status).toBe("current");
    command.run.mockResolvedValue(said("", 1, "Wavesmith needs Node.js 22.13 or newer."));
    await checkIt();
    expect((await view()).answer).toMatchObject({ status: "no-answer", message: expect.stringContaining("Wavesmith needs Node.js") });
    command.run.mockResolvedValue(said("", null));
    await checkIt();
    expect((await view()).answer).toMatchObject({ status: "no-answer", name: "no-answer-in-time", message: expect.stringContaining("It took too long.") });
    // A command from before there were names.
    command.run.mockResolvedValue(said('{"status":"newer","latest":null,"message":"A newer version"}\n'));
    await checkIt();
    expect((await view()).answer).toMatchObject({ status: "newer", name: null });
  });

  it("says without asking that the last update did not finish", async () => {
    copy.open = "unfinished-update";
    expect(await view()).toMatchObject({ unfinished: "unfinished-update", answer: null });
    expect(command.run).not.toHaveBeenCalled();
  });

  it("two clicks ask once", async () => {
    let answer: (value: CommandAnswer) => void = () => {};
    command.run.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const both = [checkIt(), checkIt()];
    await vi.waitFor(() => expect(command.run).toHaveBeenCalled());
    expect((await view()).checking).toBe(true);
    answer(answers("current"));
    await Promise.all(both);
    expect(command.run).toHaveBeenCalledTimes(1);
    expect((await view()).checking).toBe(false);
  });

  it("starts the command that outlives the app, and refuses a second update while one is under way", async () => {
    let answer: (value: CommandAnswer) => void = () => {};
    command.run.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const first = startIt();
    await vi.waitFor(() => expect(command.run).toHaveBeenCalledWith(["update", "--background", "--no-open", "--json"]));
    // While the command decides, and when it has gone on and not written anything yet.
    const second = await startIt();
    expect([second.status, await errorOf(second)]).toEqual([409, "Wavesmith is being updated already. It ends by itself."]);
    answer(said("The update has started.\n"));
    expect((await first).status).toBe(202);
    expect((await startIt()).status).toBe(409);
    expect((await checkIt()).status).toBe(409);
    expect(await view()).toMatchObject({ running: { step: null }, outcome: null });
    expect(command.run).toHaveBeenCalledTimes(1);
    // It says that it has ended.
    note({ status: "went-back", name: "went-back-running", failed: "build", finishedAt: new Date().toISOString(), message: "The update did not work." });
    expect(await view()).toMatchObject({ running: null, outcome: { status: "went-back", name: "went-back-running", failed: "build", message: "The update did not work." }, blocked: null });
  });

  it("refuses a second update that was started in Terminal, and says how far that one is", async () => {
    await lockHeld();
    note({ step: "packages" });
    expect(await view()).toMatchObject({ running: { step: "packages" }, outcome: null });
    expect((await startIt()).status).toBe(409);
    expect(service.updateNotice()).toEqual({ mark: null, running: true });
    expect(command.run).not.toHaveBeenCalled();
    // Without its lock, the same note is of an update that was cut short.
    fs.rmSync(updateLockDir(state), { recursive: true });
    expect(await view()).toMatchObject({ running: null, outcome: { status: "cut-short" } });
    // Before its first step it has changed nothing.
    note({ step: null });
    expect(await view()).toMatchObject({ running: null, outcome: null });
  });

  it("never gives a later start than the note will have, for an update that was started somewhere else", async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    note({ status: "updated", startedAt: at, finishedAt: at });
    await lockHeld();
    // The note is still the one of the update before.
    expect(await view()).toMatchObject({ running: { startedAt: null, step: null }, outcome: null });
    const startedAt = new Date().toISOString();
    note({ startedAt, step: null });
    expect(await view()).toMatchObject({ running: { startedAt, step: null } });
  });

  it("shows why the command refused, and can be tried again", async () => {
    const message = "Wavesmith could not ask whether there is a newer version.\nFix: check the internet connection, then try again.";
    command.run.mockResolvedValue(said(`Nothing was changed.\n${JSON.stringify({ status: "failed", name: "no-answer", message })}\n`, 1, message));
    const refused = await startIt();
    expect([refused.status, await refused.json()]).toEqual([
      409,
      { error: "Wavesmith could not ask whether there is a newer version. Check the internet connection, then try again.", refusal: { name: "no-answer", message } },
    ]);
    // One that could not run at all says why, and that is not for plain view.
    command.run.mockResolvedValue(said("", 1, "Wavesmith needs Node.js 22.13 or newer. Type: brew install node\n"));
    expect(await (await startIt()).json()).toEqual({
      error: "The update could not be started, so nothing was changed. Try again.",
      refusal: { name: "not-begun", message: "Wavesmith needs Node.js 22.13 or newer. Type: brew install node" },
    });
    expect((await view()).running).toBeNull();
    command.run.mockResolvedValue(said(""));
    expect((await startIt()).status).toBe(202);
  });

  it("says beforehand what an update waits for, and lets the command decide", async () => {
    command.run.mockResolvedValue(said('{"status":"failed","name":"song","message":"Wavesmith is making a song right now."}\n', 1));
    const beforehand = async (name: UpdateView["blocked"]) => {
      expect((await view()).blocked).toBe(name);
      command.run.mockClear();
      const refused = await startIt();
      expect([refused.status, command.run.mock.calls.length, (await errorOf(refused)).startsWith("Wavesmith was making a song, so")]).toEqual([409, 1, true]);
    };
    for (const status of ["queued", "running"] as const) {
      db.insert(schema.jobs).values({ id: "song", type: "generate", status, payload: "{}", createdAt: 1 }).run();
      await beforehand("song");
      db.delete(schema.jobs).run();
    }
    const progress = path.join(env.dataDir, "setup-progress.json");
    const setup = (process?: object) => fs.writeFileSync(progress, JSON.stringify({ running: true, phase: "weights", message: "", process }));
    setup({ pid: process.pid, startedAt: readProcessIdentity(process.pid)!.startedAt });
    await beforehand("setup");
    // From an older installer, which does not say which process it is. And one that is gone.
    setup();
    await beforehand("setup-unsure");
    setup({ pid: process.pid, startedAt: "before" });
    await beforehand(null);
    fs.rmSync(progress);
    const downloads = globalThis as unknown as { __wavesmithDownloads?: object };
    const none = downloads.__wavesmithDownloads;
    expect((await view()).downloading).toBe(false);
    downloads.__wavesmithDownloads = { run: { view: { state: "running" } }, last: null };
    await beforehand("download");
    // How the command learns of it (cli/real-io.ts).
    expect((await view()).downloading).toBe(true);
    downloads.__wavesmithDownloads = none;
  });

  it("can't be started from the page when Wavesmith was started another way", async () => {
    vi.stubEnv("WAVESMITH_STARTED_WITH", undefined);
    expect((await view()).blocked).toBe("another-way");
    const refused = await startIt();
    expect([refused.status, command.run.mock.calls.length]).toEqual([409, 0]);
    const body = (await refused.json()) as { error: string; refusal: { name: string } };
    expect(body.refusal.name).toBe("another-way");
    expect(body.error).toMatch(/started another way/);
    expect(body.error).not.toMatch(/wavesmith update|Terminal/);
  });

  it("an old answer is shown as old: from yesterday, or from before Wavesmith was started", async () => {
    await checkIt();
    const now = Date.now();
    const fresh = (await view()).answer!;
    expect(fresh.old).toBe(false);
    expect(answerWords(fresh, now)).toMatchObject({ strong: "Wavesmith is up to date.", plain: [expect.stringMatching(/^Checked today at \d/)] });
    const saved = (at: number, status = "current") => setSetting("update_answer", JSON.stringify({ at, status, latest: null, message: "m" }));
    saved(now - process.uptime() * 1000 - 1000);
    expect((await view()).answer!.old).toBe(true);
    // A Wavesmith that has been running for ten days.
    const up = vi.spyOn(process, "uptime").mockReturnValue(10 * 24 * 60 * 60);
    saved(now - 23 * HOUR);
    expect((await view()).answer!.old).toBe(false);
    saved(now - 25 * HOUR);
    expect((await view()).answer!.old).toBe(true);
    up.mockRestore();
    saved(now - 73 * HOUR);
    const old = (await view()).answer!;
    expect(answerWords(old, now)).toMatchObject({ strong: null, plain: ["When it was last checked, 3 days ago, Wavesmith was up to date. Check again to know about now."] });
    saved(now - 73 * HOUR, "no-answer");
    expect(answerWords((await view()).answer!, now).plain).toEqual(["The last check, 3 days ago, did not get through."]);
    expect(whenAsked(new Date(2026, 0, 2, 23, 59).getTime(), new Date(2026, 0, 3, 0, 1).getTime())).toMatch(/^yesterday at /);
  });

  it("an answer from before an update that worked is not shown after it", async () => {
    command.run.mockResolvedValue(answers("newer"));
    await checkIt();
    expect(service.updateNotice()).toEqual({ mark: "newer", running: false });
    const at = new Date(Date.now() + 1000).toISOString();
    note({ status: "went-back", startedAt: at, finishedAt: at });
    expect((await view()).answer?.status).toBe("newer");
    note({ status: "updated", startedAt: at, finishedAt: at });
    expect((await view()).answer).toBeNull();
    expect(service.updateNotice()).toEqual({ mark: null, running: false });
    command.run.mockResolvedValue(answers("unfinished"));
    setSetting("update_answer", JSON.stringify({ at: Date.now() + 2000, status: "unfinished", latest: null, message: "" }));
    expect(service.updateNotice()).toEqual({ mark: "unfinished", running: false });
  });

  it("the command gets what wavesmith start was given, and none of the values that .env added", () => {
    const now = { PATH: "/bin", PORT: "3000", MOCK_ENGINE: "1", NODE_ENV: "production", WAVESMITH_STARTED_WITH: "PATH,PORT" };
    expect(commandEnv(now)).toEqual({ PATH: "/bin", PORT: "3000" });
    expect(commandEnv({ PATH: "/bin", MOCK_ENGINE: "1" })).toEqual({ PATH: "/bin", MOCK_ENGINE: "1" });
  });
});

describe("the daily question", () => {
  const ask = vi.fn(async () => {});
  // The tests run in demo mode, which asks nobody else. This is about a copy that makes songs.
  const real = async (task: () => Promise<void>) => {
    Object.assign(env, { MOCK_ENGINE: false });
    try {
      await task();
    } finally {
      Object.assign(env, { MOCK_ENGINE: true });
    }
  };
  beforeEach(() => ask.mockClear());

  it("never asks with the switch off, and never by itself in demo mode when the site is somebody else's", async () => {
    await real(async () => {
      expect(await askIfDue(ask)).toBe(false);
      expect(await askIfDue(ask, Date.now() + 1000 * HOUR)).toBe(false);
      service.setDaily(true);
      service.setDaily(false);
      expect(await askIfDue(ask)).toBe(false);
    });
    service.setDaily(true);
    expect([await askIfDue(ask), (await view()).daily]).toEqual([false, { on: true, blocked: "Demo mode never asks by itself." }]);
    copy.place = null;
    expect(await askIfDue(ask)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    // A copy that came from this computer asks nobody else.
    copy.place = { name: "a folder on this computer", local: true };
    expect(await askIfDue(ask)).toBe(true);
  });

  it("asks at most once a day, also after a restart and a click", async () => {
    await real(async () => {
      service.setDaily(true);
      const asks = () => askIfDue(undefined);
      command.run.mockResolvedValue(answers("current"));
      const now = Date.now();
      expect(await asks()).toBe(true);
      // Turning it off and on, or starting again, is no reason to ask.
      service.setDaily(false);
      service.setDaily(true);
      forget();
      expect([await asks(), await askIfDue(ask, now + 23 * HOUR)]).toEqual([false, false]);
      expect(await askIfDue(ask, now + 25 * HOUR)).toBe(true);
      expect([command.run.mock.calls.length, ask.mock.calls.length]).toEqual([1, 1]);
      // A person asked, so the day counts from there.
      setSetting("update_asked_at", String(now - 30 * HOUR));
      await checkIt();
      expect(await askIfDue(ask)).toBe(false);
      // The clock was wrong before.
      setSetting("update_asked_at", String(now + 500 * HOUR));
      expect(await askIfDue(ask)).toBe(true);
    });
  });

  it("a failed check by itself shows nothing, and is tried again after six hours, four times a day at most", async () => {
    await real(async () => {
      service.setDaily(true);
      command.run.mockResolvedValue(answers("no-answer", "no connection"));
      const now = Date.now();
      let tries = 0;
      for (let hour = 0; hour < 24; hour += 1) {
        vi.setSystemTime(now + hour * HOUR);
        if (await askIfDue()) tries += 1;
        expect((await view()).answer).toBeNull();
        expect(service.updateNotice().mark).toBeNull();
      }
      expect([tries, command.run.mock.calls.length]).toEqual([4, 4]);
      // One that is answered makes it a day again.
      command.run.mockResolvedValue(answers("current"));
      vi.setSystemTime(now + 24 * HOUR);
      expect(await askIfDue()).toBe(true);
      vi.setSystemTime(now + 47 * HOUR);
      expect(await askIfDue()).toBe(false);
    }).finally(() => vi.useRealTimers());
  });

  it("asks when it is turned on, and a failure takes no newer version away", async () => {
    await real(async () => {
      command.run.mockResolvedValue(answers("newer"));
      await settings.PATCH(request("/api/settings", { method: "PATCH", body: '{"dailyUpdateCheck":true}' }));
      await vi.waitFor(async () => expect((await view()).answer?.status).toBe("newer"));
      command.run.mockResolvedValue(answers("no-answer", "no connection"));
      await askIfDue(undefined, Date.now() + 25 * HOUR);
      expect(command.run).toHaveBeenCalledTimes(2);
      expect((await view()).answer?.status).toBe("newer");
      // One that a person asked is shown.
      await checkIt();
      expect((await view()).answer?.status).toBe("no-answer");
    });
  });
});
