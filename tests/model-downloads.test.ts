/**
 * Choosing and downloading models from Settings, with a stand-in for uv and a
 * temporary engine folder. No model, no engine and no network: fetch is stubbed,
 * and a call without a stub fails.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/system/route";
import { POST } from "@/app/api/system/download/route";
import { db, schema } from "@/lib/db";
import { AceStepClient } from "@/lib/engine/acestep";
import { planningModelToLoad } from "@/lib/engine/planning-model";
import { MockEngineClient } from "@/lib/engine/mock";
import type { EngineHealth } from "@/lib/engine/types";
import { env } from "@/lib/env";
import { writerModel } from "@/lib/lyrics/writer-model";
import { GATEWAY_SECRET_HEADER, PEER_HEADER, WAVESMITH_REQUEST_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";
import { Queue } from "@/lib/queue";
import { deleteSetting, setSetting } from "@/lib/settings/queries";
import { downloadView, recoverDownloads, tooFull } from "@/lib/setup/downloads";
import { folderBytes, modelReady } from "@/lib/setup/model-files";
import { setupCommand } from "@/lib/setup/setup-command";
import { ENGINE_PROGRAM } from "@/cli/engine-installed";
import type { DownloadView, SystemReport } from "@/lib/setup/recommend";
import { waitFor } from "./wait";

/** Loading models has a request of its own (tests/patient-fetch.test.ts). Here it goes to the same stand-in as the rest. */
vi.mock("@/lib/engine/patient-fetch", () => ({ patientFetch: (url: string, init: RequestInit) => fetch(url, init) }));

const SMALL = "acestep-5Hz-lm-0.6B";
const STANDARD = "acestep-5Hz-lm-1.7B";
const LARGE = "acestep-5Hz-lm-4B";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wavesmith-models-")));
const bin = path.join(root, "bin");
const engineDir = path.join(root, "engine");
const checkpoints = path.join(engineDir, "checkpoints");
const lock = path.join(checkpoints, ".wavesmith-download.json");
const original = { mock: env.MOCK_ENGINE, engine: env.ENGINE_DIR, path: process.env.PATH };
const fetchMock = vi.fn<typeof fetch>();
const errors = vi.spyOn(console, "error").mockImplementation(() => {});

const SMALL_FILES = ["added_tokens.json", "chat_template.jinja", "config.json", "merges.txt", "special_tokens_map.json", "tokenizer.json", "tokenizer_config.json", "vocab.json"];

function weights(bytes: number): Buffer {
  const header = Buffer.from(JSON.stringify({ __metadata__: { format: "pt" }, w: { dtype: "U8", shape: [bytes], data_offsets: [0, bytes] } }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  return Buffer.concat([size, header, Buffer.alloc(bytes, 1)]);
}

function writeModel(folder: string, change: (files: Record<string, Buffer | string>) => void = () => {}): void {
  const files: Record<string, Buffer | string> = Object.fromEntries(SMALL_FILES.map((name) => [name, "{}"]));
  files["model.safetensors"] = weights(5000);
  change(files);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), body);
}
const folder = (model: string) => path.join(checkpoints, model);

/** Stands in for uv. It answers the engine's hardware check and "downloads" what mode says. */
const FAKE_UV = `#!/bin/bash
here="${bin}"
printf '%s\\n' "$*" >> "$here/calls"
env > "$here/env"
if [[ "$*" == *gpu_config* ]]; then cat "$here/check"; exit 0; fi
while [[ $# -gt 0 ]]; do
  case "$1" in --model) model="$2"; shift ;; --dir) dir="$2"; shift ;; esac
  shift
done
mode="$(cat "$here/mode")"
mkdir -p "$dir/$model"
case "$mode" in
  ok) cp "$here/template/"* "$dir/$model/" ;;
  short) cp "$here/template/"* "$dir/$model/"; printf 'cut' > "$dir/$model/model.safetensors" ;;
  error) echo "Traceback: secret detail" >&2; exit 1 ;;
  full) echo "OSError: [Errno 28] No space left on device" >&2; exit 1 ;;
  hang|stubborn)
    [[ "$mode" == stubborn ]] && trap '' TERM
    printf 'half' > "$dir/$model/model.safetensors"
    sleep 300 & echo "$!" > "$here/grandchild"
    while true; do wait; [[ "$mode" == stubborn ]] || exit 143; sleep 1; done ;;
esac
`;
const mode = (name: string) => fs.writeFileSync(path.join(bin, "mode"), name);
const calls = () => (fs.existsSync(path.join(bin, "calls")) ? fs.readFileSync(path.join(bin, "calls"), "utf8") : "");
const downloads = () => calls().split("\n").filter((l) => l.includes("acestep-download"));
function check(usableGb: number, available: string[], recommended = available.at(-1) ?? ""): void {
  fs.writeFileSync(path.join(bin, "check"), `log line\n${JSON.stringify({ tier: "tierX", usableGb, recommended, available })}\n`);
  delete (globalThis as { __wavesmithHardware?: unknown }).__wavesmithHardware;
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** An ended process keeps its number until the system has cleared it away, a moment later. */
const gone = (pid: number) => waitFor(() => expect(alive(pid)).toBe(false));
const grandchild = async () => {
  const file = path.join(bin, "grandchild");
  await waitFor(() => expect(fs.readFileSync(file, "utf8").trim()).toMatch(/^\d+$/));
  return Number(fs.readFileSync(file, "utf8"));
};

const macHeaders = {
  host: "127.0.0.1:3000",
  origin: "http://127.0.0.1:3000",
  "content-type": "application/json",
  [PEER_HEADER]: "127.0.0.1",
  [WAVESMITH_REQUEST_HEADER]: "1",
};
const phoneHeaders = {
  host: "100.64.0.8:8787",
  "content-type": "application/json",
  [PEER_HEADER]: "100.64.0.8",
  [WAVESMITH_REQUEST_HEADER]: "1",
  [GATEWAY_SECRET_HEADER]: gatewaySecret(),
};
const URL_SYSTEM = "http://127.0.0.1:3000/api/system";
async function call(route: (req: Request) => Promise<Response>, method: string, body?: unknown, headers: Record<string, string> = macHeaders) {
  const res = await route(new Request(URL_SYSTEM, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: res.status, body: (await res.json()) as { error?: string; download?: DownloadView; warning?: string | null } };
}
const post = (body: unknown, headers?: Record<string, string>) => call(POST, "POST", body, headers);
const patch = (body: unknown, headers?: Record<string, string>) => call(PATCH, "PATCH", body, headers);
const start = (planningModel: string) => post({ action: "start", planningModel });
const report = async () => (await call(GET, "GET")).body as unknown as SystemReport;
const ended = () => waitFor(() => {
  const view = downloadView();
  expect(view?.state).not.toBe("running");
  expect(view).not.toBeNull();
  return view!;
});
const setup = (running: boolean) => {
  const file = path.join(env.dataDir, "setup-progress.json");
  if (running) fs.writeFileSync(file, JSON.stringify({ running: true, phase: "weights", message: "Downloading" }));
  else fs.rmSync(file, { force: true });
};

beforeEach(() => {
  env.MOCK_ENGINE = false;
  env.ENGINE_DIR = engineDir;
  // The person's own .env must not decide what is tested.
  env.ENGINE_INIT_LM_MODEL = STANDARD;
  env.initLmModelIsSet = false;
  process.env.PATH = `${bin}${path.delimiter}${original.path}`;
  for (const dir of [bin, engineDir]) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(engineDir, ".venv", "bin"), { recursive: true });
  fs.writeFileSync(path.join(engineDir, ENGINE_PROGRAM), "");
  fs.mkdirSync(checkpoints);
  fs.writeFileSync(path.join(bin, "uv"), FAKE_UV, { mode: 0o755 });
  writeModel(path.join(bin, "template"));
  writeModel(folder(STANDARD));
  check(25, [SMALL, STANDARD, LARGE]);
  mode("ok");
  delete (globalThis as { __wavesmithDownloads?: unknown }).__wavesmithDownloads;
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("no stub for this call"));
  vi.stubGlobal("fetch", fetchMock);
  errors.mockClear();
});

afterEach(async () => {
  await post({ action: "cancel" });
  setup(false);
  deleteSetting("planning_model");
  deleteSetting("writer_model");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(() => {
  env.MOCK_ENGINE = original.mock;
  env.ENGINE_DIR = original.engine;
  process.env.PATH = original.path;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("how much of a download has arrived", () => {
  it("counts what was written, not the length an unfinished file already has", () => {
    const dir = fs.mkdtempSync(path.join(root, "sparse-"));
    const file = path.join(dir, "weights.incomplete");
    const fd = fs.openSync(file, "w");
    const piece = Buffer.alloc(1024 * 1024, 1);
    // The downloader writes the last piece first. The file then says 64 MB, and 1 MB is there.
    fs.writeSync(fd, piece, 0, piece.length, 63 * piece.length);
    fs.fsyncSync(fd);
    expect(fs.statSync(file).size).toBe(64 * piece.length);
    const first = folderBytes(dir);
    expect(first).toBeGreaterThanOrEqual(piece.length);
    expect(first).toBeLessThan(8 * piece.length);
    // The length stays the same while more arrives. The count must move, or the download looks stalled and is stopped.
    fs.writeSync(fd, piece, 0, piece.length, 0);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    expect(folderBytes(dir)).toBeGreaterThan(first);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("is a model whole", () => {
  it("only with every file it needs, and weights as long as their header says", () => {
    writeModel(folder(SMALL));
    expect(modelReady(SMALL)).toBe(true);
    const broken: Array<(files: Record<string, Buffer | string>) => void> = [
      (f) => delete f["tokenizer.json"],
      (f) => (f["config.json"] = ""),
      (f) => delete f["model.safetensors"],
      (f) => (f["model.safetensors"] = weights(5000).subarray(0, 4000)),
      (f) => (f["model.safetensors"] = Buffer.concat([weights(5000), Buffer.from("x")])),
      (f) => (f["model.safetensors"] = Buffer.alloc(4000, 255)),
      (f) => (f["model.safetensors"] = "short"),
    ];
    for (const change of broken) {
      writeModel(folder(SMALL), change);
      expect(modelReady(SMALL), String(change)).toBe(false);
    }
  });

  it("in several files, needs every part the index names, and no path outside", () => {
    const index = (parts: string[]) => JSON.stringify({ weight_map: Object.fromEntries(parts.map((p, i) => [`t${i}`, p])) });
    const parts = ["model-00001-of-00002.safetensors", "model-00002-of-00002.safetensors"];
    const split = (names: string[], present: string[]) =>
      writeModel(folder(LARGE), (f) => {
        delete f["model.safetensors"];
        f["model.safetensors.index.json"] = index(names);
        for (const name of present) f[name] = weights(100);
      });
    split(parts, parts);
    expect(modelReady(LARGE)).toBe(true);
    split(parts, parts.slice(0, 1));
    expect(modelReady(LARGE)).toBe(false);
    split([`../${STANDARD}/model.safetensors`], []);
    expect(modelReady(LARGE)).toBe(false);
    split([], []);
    expect(modelReady(LARGE)).toBe(false);
  });
});

describe("downloading a planning model", () => {
  it("runs the engine's downloader for that one model, and then it can be used", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "do-not-pass-on");
    expect((await start(SMALL)).status).toBe(202);
    expect(await ended()).toMatchObject({ state: "done", model: SMALL, message: null });
    expect(downloads()).toEqual([
      `run --no-sync --directory ${engineDir} acestep-download --model ${SMALL} --skip-main --force --dir ${checkpoints}`,
    ]);
    expect(fs.readFileSync(path.join(bin, "env"), "utf8")).not.toContain("do-not-pass-on");
    expect(fs.existsSync(lock)).toBe(false);
    expect((await report()).planning.models[0]).toMatchObject({ name: SMALL, state: "ready" });
    // A download does not choose.
    expect(await planningModelToLoad()).toBe(STANDARD);
    // The answer already holds the choice, and so does the next report.
    expect(await patch({ planningModel: SMALL })).toEqual({ status: 200, body: { next: { model: SMALL, note: null, stop: null }, warning: null } });
    expect((await report()).planning).toMatchObject({ next: { model: SMALL } });
    vi.unstubAllEnvs();
  });

  it.each([
    ["short", "some files are missing or cut short"],
    ["error", "stopped with an error"],
    ["full", "The disk is full."],
  ])("ends as failed when the downloader ends with: %s", async (name, message) => {
    mode(name);
    await start(SMALL);
    const view = await ended();
    expect(view.state).toBe("failed");
    expect(view.message).toContain(message);
    expect(view.message).not.toContain("secret detail");
    expect((await report()).planning.models[0]!.state).not.toBe("ready");
    expect((await patch({ planningModel: SMALL })).status).toBe(409);
    // Trying again works, also with the old files in the way.
    mode("ok");
    expect((await start(SMALL)).status).toBe(202);
    expect((await ended()).state).toBe("done");
  });

  it.each(["hang", "stubborn"])("cancel ends every process and keeps what has arrived (%s)", { timeout: 20_000 }, async (name) => {
    mode(name);
    await start(SMALL);
    const pid = await grandchild();
    expect(alive(pid)).toBe(true);
    expect((await report()).planning.models[0]!.state).toBe("partial");
    expect((await post({ action: "cancel" })).status).toBe(200);
    await gone(pid);
    expect(downloadView()).toMatchObject({ state: "cancelled", message: "Cancelled. What has arrived is still on the disk." });
    expect(fs.readFileSync(path.join(folder(SMALL), "model.safetensors"), "utf8")).toBe("half");
    expect(fs.existsSync(lock)).toBe(false);
    expect((await report()).planning.models[0]!.state).toBe("partial");
    // Removing is a step of its own.
    expect((await post({ action: "remove", planningModel: SMALL })).status).toBe(200);
    expect(fs.existsSync(folder(SMALL))).toBe(false);
    expect((await post({ action: "cancel" })).status).toBe(409);
  });

  it("two clicks at once start one download, and another model has to wait", async () => {
    mode("hang");
    const answers = await Promise.all([start(SMALL), start(SMALL), start(LARGE)]);
    expect(answers.map((a) => a.status)).toEqual([202, 202, 409]);
    await grandchild();
    expect((await post({ action: "start", writerModel: "dolphin3:8b" })).status).toBe(409);
    expect((await post({ action: "remove", planningModel: SMALL })).status).toBe(409);
    expect(downloads()).toHaveLength(1);
  });

  it("is refused with a reason, and nothing is started", async () => {
    check(10, [SMALL]);
    expect((await start(LARGE)).body.error).toContain("too little memory for Large (4B)");
    expect((await start(STANDARD)).body.error).toContain("already on this computer");
    fs.rmSync(folder(STANDARD), { recursive: true });
    expect((await start(STANDARD)).body.error).toContain("comes with setup");
    setup(true);
    expect((await start(SMALL)).body.error).toContain("Setup is still running");
    setup(false);
    vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 3, bsize: 1e9 } as unknown as fs.BigIntStatsFs);
    expect((await start(SMALL)).body.error).toBe(
      "Not enough room: this needs 3.4 GB free (the download, and 2.0 GB to spare), and there is 3.0 GB free on the disk that holds the music engine.",
    );
    vi.restoreAllMocks();
    fs.rmSync(path.join(engineDir, ".venv"), { recursive: true });
    expect((await start(SMALL)).body.error).toContain("not installed yet");
    expect(downloads()).toEqual([]);
    expect(fs.existsSync(lock)).toBe(false);
    expect(downloadView()).toBeNull();
  });

  it("stops when setup is started meanwhile", async () => {
    mode("hang");
    await start(SMALL);
    const pid = await grandchild();
    setup(true);
    expect((await ended()).message).toContain("Setup was started, so this download was stopped.");
    await gone(pid);
  });

  it("accepts only the listed names", async () => {
    for (const name of ["acestep-5Hz-lm-9B", "--help", "../../etc", `${SMALL}; touch x`, "", 3, null]) {
      expect((await post({ action: "start", planningModel: name })).status).toBe(400);
      expect((await patch({ planningModel: name })).status).toBe(400);
      expect((await post({ action: "remove", planningModel: name })).status).toBe(400);
      expect((await post({ action: "start", writerModel: name })).status).toBe(400);
    }
    expect((await post({ action: "start", planningModel: SMALL, extra: 1 })).status).toBe(400);
    expect(calls()).toBe("");
  });
});

describe("a download that Wavesmith did not see end", () => {
  type Proc = { pid: number; startedAt: string };
  /**
   * A downloader left by another Wavesmith. The app starts it and writes the lock;
   * then the lock gets another owner and the app forgets the download, as after a restart.
   */
  async function leftover(owner: (child: Proc) => Proc) {
    mode("hang");
    await start(SMALL);
    const pid = await grandchild();
    const child = await waitFor(() => {
      const found = (JSON.parse(fs.readFileSync(lock, "utf8")) as { child: Proc | null }).child;
      expect(found).not.toBeNull();
      return found!;
    });
    delete (globalThis as { __wavesmithDownloads?: unknown }).__wavesmithDownloads;
    fs.writeFileSync(lock, JSON.stringify({ model: SMALL, owner: owner(child), child }));
    return { child, pid };
  }

  it("is ended at the next start, and shown as unfinished", async () => {
    const { child, pid } = await leftover(() => ({ pid: 999_999, startedAt: "Thu Jan  1 00:00:00 2026" }));
    await recoverDownloads();
    await gone(pid);
    await gone(child.pid);
    expect(fs.existsSync(lock)).toBe(false);
    const { download, planning } = await report();
    expect(download).toMatchObject({ state: "failed", model: SMALL });
    expect(download?.message).toContain("Wavesmith was closed before this download was finished.");
    expect(planning.models[0]!.state).toBe("partial");
    expect((await post({ action: "remove", planningModel: SMALL })).status).toBe(200);
    expect(fs.existsSync(folder(SMALL))).toBe(false);
  });

  it("is left alone while the other Wavesmith is still running", async () => {
    // Any other running process will do as the owner; the downloader's start time is known.
    const { child, pid } = await leftover((running) => running);
    expect((await start(SMALL)).body.error).toContain("Another copy of Wavesmith");
    expect(alive(pid)).toBe(true);
    process.kill(-child.pid, "SIGKILL");
    await gone(pid);
  });

  it("never signals a process that only has the same number", async () => {
    const stranger = spawn("sleep", ["300"], { detached: true, stdio: "ignore" });
    fs.writeFileSync(lock, JSON.stringify({ model: SMALL, owner: { pid: 999_999, startedAt: "x" }, child: { pid: stranger.pid, startedAt: "some other time" } }));
    await recoverDownloads();
    expect(alive(stranger.pid!)).toBe(true);
    stranger.kill("SIGKILL");
  });

  it("a whole or a setup model is not removed", async () => {
    writeModel(folder(SMALL));
    expect((await post({ action: "remove", planningModel: SMALL })).status).toBe(409);
    writeModel(folder(STANDARD), (f) => delete f["config.json"]);
    expect((await post({ action: "remove", planningModel: STANDARD })).status).toBe(409);
    expect(modelReady(SMALL)).toBe(true);
    expect(fs.existsSync(folder(STANDARD))).toBe(true);
  });
});

describe("a hang-up", () => {
  const hook = path.resolve("lib/setup/end-with-app.ts");

  it("hang-up of the app ends the downloader and what it started", async () => {
    // A process of its own, because the signal is real.
    const code = `
      import { spawn } from "node:child_process";
      const { endWithApp } = await import(${JSON.stringify(hook)});
      const child = spawn("/bin/bash", ["-c", "sleep 300 & echo $!; wait"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
      endWithApp(() => child.pid);
      child.stdout.once("data", (d) => console.log(child.pid + " " + String(d).trim()));
      setInterval(() => {}, 1000);`;
    const app = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "ignore"] });
    const ended = new Promise((resolve) => app.on("exit", resolve));
    const line = await new Promise<string>((resolve) => app.stdout.once("data", (d: Buffer) => resolve(d.toString())));
    const pids = line.trim().split(" ").map(Number);
    expect(pids.map(alive)).toEqual([true, true]);
    app.kill("SIGHUP");
    expect(await ended).toBe(129);
    await waitFor(() => expect(pids.map(alive)).toEqual([false, false]));
  });

  it("hang-up handling is in place once a download has started", async () => {
    await start(SMALL);
    await ended();
    expect(process.listenerCount("SIGHUP")).toBe(1);
  });
});

describe("the choice of a planning model", () => {
  const sent = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/v1/init")).map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
  const answer = (data: unknown) => new Response(JSON.stringify({ data, code: 200, error: null }), { headers: { "content-type": "application/json" } });
  const client = () => new AceStepClient("http://127.0.0.1:9", planningModelToLoad);

  it("needs a whole model", async () => {
    expect((await patch({ planningModel: SMALL })).body.error).toContain("Download it first");
    expect(await planningModelToLoad()).toBe(STANDARD);
  });

  it("there is a way back to Standard on a computer where the engine lists only Small", async () => {
    writeModel(folder(SMALL));
    check(7.5, [SMALL]);
    expect((await patch({ planningModel: SMALL })).body.warning).toBeNull();
    expect(await planningModelToLoad()).toBe(SMALL);
    const back = await patch({ planningModel: STANDARD });
    expect(back.status).toBe(200);
    expect(back.body.warning).toBe(
      "Standard (1.7B) is larger than the engine suggests for this computer. It may be slow, or the engine may fail to load it. If that happens, choose Small (0.6B).",
    );
    expect(await planningModelToLoad()).toBe(STANDARD);
    expect((await report()).planning.models.map((m) => m.larger)).toEqual([false, true, true]);
  });

  /** The real queue. Loading goes through the real client, the song itself is the demo clip. */
  class ColdEngine extends MockEngineClient {
    override async health(): Promise<EngineHealth> {
      return { state: "ready", modelsInitialized: false, llmInitialized: false, loadedModel: "acestep-v15-turbo", loadedLmModel: null };
    }
    override warmUp = () => client().warmUp();
  }
  async function forge() {
    const queue = new Queue({ engine: new ColdEngine(), pollMs: 5 });
    const id = queue.enqueue("generate", { prompt: "calm piano", lyrics: "", instrumental: true, variations: 1 });
    return waitFor(() => {
      const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get()!;
      expect(["succeeded", "failed"]).toContain(job.status);
      return job;
    });
  }

  it("a damaged Standard is never sent: Small is used, and the page and the job say so", async () => {
    writeModel(folder(SMALL));
    fs.writeFileSync(path.join(folder(STANDARD), "model.safetensors"), "cut");
    fetchMock.mockImplementation(async () => answer({}));
    const note = "The files of Standard (1.7B) are missing or cut short, so Small (0.6B) is used instead.";
    expect((await report()).planning.next).toEqual({ model: SMALL, note, stop: null });
    const job = await forge();
    expect(sent()).toEqual([{ init_llm: true, lm_model_path: SMALL }]);
    expect(job.status).toBe("succeeded");
    expect(JSON.parse(job.result!)).toMatchObject({ note });
  });

  it("a missing Standard is never sent, nor is Small, because the engine would fetch Standard anyway", async () => {
    writeModel(folder(SMALL));
    fs.rmSync(folder(STANDARD), { recursive: true });
    fetchMock.mockImplementation(async () => answer({}));
    for (const choose of [false, true]) {
      if (choose) expect((await patch({ planningModel: SMALL })).status).toBe(200);
      expect((await report()).planning.next).toMatchObject({ model: null, stop: expect.stringMatching(/ && \.\/scripts\/install\.sh$/) as string });
      const job = await forge();
      expect(job.status).toBe("failed");
      expect(job.error).toContain("Standard (1.7B) is not on this computer.");
      expect(job.error).toContain(setupCommand());
    }
    await expect(client().useDitModel("acestep-v15-base")).rejects.toThrow("Standard (1.7B) is not on this computer.");
    expect(sent()).toEqual([]);
  });

  const OPTIONAL = ["added_tokens.json", "merges.txt", "special_tokens_map.json", "vocab.json"];

  it("Standard without the optional files is whole, and its name is sent", async () => {
    writeModel(folder(STANDARD), (f) => OPTIONAL.forEach((name) => delete f[name]));
    expect(fs.readdirSync(folder(STANDARD)).sort()).toEqual(["chat_template.jinja", "config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json"]);
    fetchMock.mockImplementation(async () => answer({}));
    expect((await report()).planning).toMatchObject({ next: { model: STANDARD, note: null, stop: null } });
    expect((await report()).planning.models[1]!.state).toBe("ready");
    expect((await forge()).status).toBe("succeeded");
    expect(sent()).toEqual([{ init_llm: true, lm_model_path: STANDARD }]);
  });

  it("an engine installed elsewhere is believed over an empty folder here", async () => {
    fs.rmSync(checkpoints, { recursive: true });
    const engine = (data: unknown) => fetchMock.mockImplementation(async (url) => (String(url).endsWith("/v1/model_inventory") ? answer(data) : Promise.reject(new Error("offline"))));
    engine({ lm_models: [{ name: SMALL }, { name: STANDARD }], loaded_lm_model: null });
    expect(await planningModelToLoad()).toBe(STANDARD);
    engine({ lm_models: [{ name: LARGE }], loaded_lm_model: LARGE });
    expect(await planningModelToLoad()).toBe(LARGE);
    expect((await report()).planning.next).toMatchObject({ fromEngine: true, note: null, stop: null });
    setSetting("planning_model", SMALL);
    expect((await report()).planning.next).toMatchObject({ model: LARGE, note: "The music engine does not have Small (0.6B), so Large (4B) is used instead." });
    setSetting("planning_model", STANDARD);
    // It has no Standard either, so it would download it. Or it says nothing useful.
    for (const data of [{ lm_models: [{ name: SMALL }], loaded_lm_model: null }, { lm_models: [], loaded_lm_model: null }, { lm_models: "x" }, null]) {
      engine(data);
      await expect(planningModelToLoad()).rejects.toThrow("Standard (1.7B) is not on this computer.");
    }
    // With the engine's other files here, this is its folder, and the missing model is really missing.
    engine({ lm_models: [{ name: STANDARD }], loaded_lm_model: STANDARD });
    fs.mkdirSync(path.join(checkpoints, "vae"), { recursive: true });
    await expect(planningModelToLoad()).rejects.toThrow("Standard (1.7B) is not on this computer.");
  });

  it("an explicit ENGINE_INIT_LM_MODEL is sent as it is, and a choice in Settings goes first", async () => {
    const before = { name: env.ENGINE_INIT_LM_MODEL, set: env.initLmModelIsSet };
    try {
      env.initLmModelIsSet = true;
      env.ENGINE_INIT_LM_MODEL = "/models/my own lm";
      expect(await planningModelToLoad()).toBe("/models/my own lm");
      writeModel(folder(SMALL));
      await patch({ planningModel: SMALL });
      expect(await planningModelToLoad()).toBe(SMALL);
    } finally {
      env.ENGINE_INIT_LM_MODEL = before.name;
      env.initLmModelIsSet = before.set;
    }
  });

  it("with no whole planning model the name is never sent, and the reason is plain", async () => {
    fs.writeFileSync(path.join(folder(STANDARD), "model.safetensors"), "cut");
    writeModel(folder(SMALL), (f) => delete f["tokenizer.json"]);
    fetchMock.mockImplementation(async (url) =>
      answer(String(url).endsWith("/health") ? { models_initialized: false, llm_initialized: false, loaded_model: "acestep-v15-turbo", loaded_lm_model: null } : {}),
    );
    expect((await forge()).error).toContain("No planning model is whole on this computer.");
    await expect(client().enhance({ prompt: "p", lyrics: "" })).rejects.toThrow("No planning model is whole on this computer.");
    expect(sent()).toEqual([]);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/format_input"))).toEqual([]);
    setup(true);
    expect((await report()).planning.next.stop).toContain("Setup is still getting");
  });

  it("goes into the warm-up and both halves of the Extend swap", async () => {
    writeModel(folder(SMALL));
    await patch({ planningModel: SMALL });
    fetchMock.mockImplementation(async () => answer({}));
    await client().warmUp();
    await client().useDitModel("acestep-v15-base");
    await client().useDitModel("acestep-v15-turbo");
    expect(sent()).toEqual([
      { init_llm: true, lm_model_path: SMALL },
      { model: "acestep-v15-base", slot: 1, init_llm: true, lm_model_path: SMALL },
      { model: "acestep-v15-turbo", slot: 1, init_llm: true, lm_model_path: SMALL },
    ]);
  });

  it("is passed over when its files are gone, and Settings says so", async () => {
    writeModel(folder(SMALL));
    await patch({ planningModel: SMALL });
    fs.rmSync(path.join(folder(SMALL), "model.safetensors"));
    expect(await planningModelToLoad()).toBe(STANDARD);
    expect((await report()).planning).toMatchObject({
      next: { model: STANDARD, note: "The files of Small (0.6B) are missing or cut short, so Standard (1.7B) is used instead." },
    });
  });

  it("is loaded before Enhance on a cold engine, and only then", async () => {
    writeModel(folder(SMALL));
    const health = (llm: boolean) => ({ models_initialized: false, llm_initialized: llm, loaded_model: "acestep-v15-turbo", loaded_lm_model: null });
    const engine = (llm: boolean) => fetchMock.mockImplementation(async (url) => answer(String(url).endsWith("/health") ? health(llm) : { caption: "c" }));
    engine(false);
    await client().enhance({ prompt: "p", lyrics: "" });
    expect(sent()).toEqual([]);
    await patch({ planningModel: SMALL });
    await client().enhance({ prompt: "p", lyrics: "" });
    expect(sent()).toEqual([{ init_llm: true, lm_model_path: SMALL }]);
    engine(true);
    await client().enhance({ prompt: "p", lyrics: "" });
    expect(sent()).toHaveLength(1);
  });
});

describe("GET /api/system", () => {
  it("takes the engine's answer, asks once, and says estimate when it fails", async () => {
    expect((await report()).engine).toMatchObject({ source: "engine", recommended: LARGE, usableGb: 25, installed: true, checkFailed: false });
    await report();
    expect(calls().split("\n").filter((l) => l.includes("from acestep.gpu_config"))).toHaveLength(1);
    fs.writeFileSync(path.join(bin, "check"), "Traceback");
    delete (globalThis as { __wavesmithHardware?: unknown }).__wavesmithHardware;
    expect((await report()).engine).toMatchObject({ source: "estimate", checkFailed: true });
  });

  it("without an engine is an estimate and runs nothing", async () => {
    fs.rmSync(path.join(engineDir, ".venv"), { recursive: true });
    expect((await report()).engine).toMatchObject({
      source: "estimate",
      installed: false,
      checkFailed: false,
      inUse: "The music engine is not installed, so no model is loaded.",
    });
    expect(calls()).toBe("");
  });

  it("in demo mode touches neither uv, the engine folder nor the network", async () => {
    env.MOCK_ENGINE = true;
    const data = await report();
    expect(data).toMatchObject({ demo: true, engine: { source: "estimate" }, writer: { ollama: "unknown" }, download: null });
    expect(data.planning.models.map((m) => m.state)).toEqual(["unknown", "unknown", "unknown"]);
    for (const answer of [
      await start(SMALL),
      await post({ action: "start", writerModel: "dolphin3:8b" }),
      await post({ action: "remove", planningModel: SMALL }),
      await patch({ planningModel: STANDARD }),
      await patch({ writerModel: "x" }),
    ]) {
      expect(answer.status).toBe(409);
      expect(answer.body.error).toContain("Demo mode");
    }
    expect(calls()).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not for a paired phone, nor for a page elsewhere", async () => {
    const foreign = { ...macHeaders, origin: "https://example.com" };
    for (const answer of [
      await call(GET, "GET", undefined, phoneHeaders),
      await post({ action: "start", planningModel: SMALL }, phoneHeaders),
      await post({ action: "cancel" }, phoneHeaders),
      await patch({ planningModel: STANDARD }, phoneHeaders),
      await patch({ writerModel: "x" }, phoneHeaders),
      await post({ action: "start", planningModel: SMALL }, foreign),
    ]) {
      expect(answer.status).toBe(403);
    }
    expect(calls()).toBe("");
  });
});

describe("the writing model in Ollama", () => {
  const TAG = "dolphin3:8b";
  const tags = (...models: unknown[]) => new Response(JSON.stringify({ models }));
  /** A pull that sends these lines, and stays open when told to. */
  function pull(lines: unknown[], open = false) {
    let aborted = false;
    fetchMock.mockImplementation(async (url, init) => {
      if (!String(url).endsWith("/api/pull")) return tags();
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const line of lines) controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
            init?.signal?.addEventListener("abort", () => {
              aborted = true;
              controller.error(new DOMException("aborted", "AbortError"));
            });
            if (!open) controller.close();
          },
        }),
      );
    });
    return { wasAborted: () => aborted };
  }
  const startWriter = () => post({ action: "start", writerModel: TAG });

  it("lists what can write, and chooses only from that list", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/api/tags")
        ? tags({ name: "granite3.3:8b", size: 5, capabilities: ["completion", "tools"] }, { name: "bge-m3:latest", size: 1, capabilities: ["embedding"] }, { name: "old:1", size: 2 })
        : Promise.reject(new Error("offline")),
    );
    expect((await report()).writer).toMatchObject({ ollama: "running", installed: [{ name: "granite3.3:8b", bytes: 5 }, { name: "old:1", bytes: 2 }] });
    expect((await patch({ writerModel: "bge-m3:latest" })).status).toBe(409);
    expect((await patch({ writerModel: "granite3.3:8b" })).status).toBe(200);
    expect(writerModel()).toBe("granite3.3:8b");
  });

  it("reports progress and is done only on Ollama's word", async () => {
    pull([{ status: "pulling manifest" }, { digest: "a", total: 100, completed: 100 }, { status: "success" }]);
    expect((await startWriter()).status).toBe(202);
    expect(await ended()).toMatchObject({ state: "done", kind: "writer", completedBytes: 100 });
    pull([{ digest: "a", total: 100, completed: 100 }]);
    await startWriter();
    expect(await ended()).toMatchObject({ state: "failed", message: "The download stopped before it was finished." });
  });

  it("shows its own sentence for Ollama's error", async () => {
    pull([{ error: "write /Users/x/.ollama: no space left on device" }]);
    await startWriter();
    expect((await ended()).message).toBe("The disk that Ollama uses is full.");
  });

  it("cancel hangs up", async () => {
    const { wasAborted } = pull([{ digest: "a", total: 100, completed: 10 }], true);
    await startWriter();
    await waitFor(() => expect(downloadView()?.completedBytes).toBe(10));
    expect((await post({ action: "cancel" })).status).toBe(200);
    expect(wasAborted()).toBe(true);
    expect(downloadView()?.state).toBe("cancelled");
  });
});

it("says how much room is needed", () => {
  expect(tooFull(1e9, 3e9, "here")).toBeNull();
  expect(tooFull(1e9, null, "here")).toBeNull();
  expect(tooFull(8.4e9, 5e9, "here")).toContain("needs 10.4 GB free");
});
