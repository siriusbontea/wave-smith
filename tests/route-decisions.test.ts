/**
 * Every route of the app, with two recorded decisions: how a write is guarded, and
 * what a paired phone may do and see. A new route fails the first test until somebody
 * has decided both. The other tests hold the routes to what the table says.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { lastOutput } from "@/lib/audio/ffmpeg";
import { GATEWAY_SECRET_HEADER, PEER_HEADER, WAVESMITH_REQUEST_HEADER } from "@/lib/phone/headers";
import { hideFolders } from "@/lib/phone/hide-folders";
import { gatewaySecret } from "@/lib/phone/secret";
import { setupCommand } from "@/lib/setup/setup-command";
import { proxy } from "@/proxy";

interface Decision {
  /** "reads": changes nothing. "guarded": proxy.ts refuses it without the app's own header, type and address. */
  write: "reads" | "guarded";
  /** "refused": answers 403 to a paired phone. */
  phone: "allowed" | "refused";
  /** What a phone sees here, or why it may do this. */
  why: string;
}

const reads = (why: string): Decision => ({ write: "reads", phone: "allowed", why });
const phoneMay = (why: string): Decision => ({ write: "guarded", phone: "allowed", why });
const computerOnly = (why: string): Decision => ({ write: "guarded", phone: "refused", why });

const DECISIONS: Record<string, Decision> = {
  "POST /api/assist": phoneMay("Writing a title or a description is part of making a song. Its errors are fixed sentences."),
  "GET /api/audio/[...path]": reads("The songs themselves. Only files inside the audio folder, by their place in it."),
  "POST /api/enhance": phoneMay("Part of making a song. Folders are taken out of an error."),
  "POST /api/generate": phoneMay("Making songs is what a phone is paired for, also with a hosted engine that costs money."),
  "GET /api/health": reads("States and model names. The installer's line and the free space are for the computer only."),
  "GET /api/jobs": reads("The queue. Folders are taken out of an error."),
  "POST /api/jobs/[id]/stop": phoneMay("Whoever can start a job can stop it."),
  "GET /api/library/export": reads("The same songs as the library, as a file. Audio by its place in the audio folder."),
  "POST /api/library/import": computerOnly("It can overwrite songs that are there."),
  "POST /api/lyrics": phoneMay("Part of making a song. Folders are taken out of an error and a note."),
  "GET /api/phone": reads("Whether access is on. Codes, addresses and other phones are for the computer only."),
  "POST /api/phone": computerOnly("Who may connect is decided at the computer."),
  "GET /api/settings": reads("Choices, sizes and model names. Folders, key endings and a custom address are for the computer only."),
  "PATCH /api/settings": computerOnly("Keys, services and engines are chosen at the computer."),
  "GET /api/setup": reads("The step setup is at, in fixed sentences."),
  "GET /api/songs": reads("The library. Audio by its place in the audio folder."),
  "GET /api/songs/[id]": reads("One song. Audio by its place in the audio folder."),
  "PATCH /api/songs/[id]": phoneMay("A paired phone uses the whole library, also to rename a song or mark a favourite."),
  "DELETE /api/songs/[id]": phoneMay("A paired phone uses the whole library, also to delete a song (docs/PHONE.md says so)."),
  "POST /api/songs/[id]/align": phoneMay("Work on a song. The result and its error come through the queue."),
  "GET /api/songs/[id]/download": reads("The song as a file. Folders are taken out of an error."),
  "POST /api/songs/[id]/edit": phoneMay("Work on a song. The result and its error come through the queue."),
  "POST /api/songs/[id]/midi": phoneMay("Work on a song. The result and its error come through the queue."),
  "POST /api/songs/[id]/stems": phoneMay("Work on a song. The result and its error come through the queue."),
  "GET /api/songs/[id]/stems/download": reads("The parts as a file. Folders are taken out of an error."),
  "GET /api/system": { write: "reads", phone: "refused", why: "The hardware and the models of the computer." },
  "PATCH /api/system": computerOnly("Which models are used is decided at the computer."),
  "POST /api/system/download": computerOnly("It downloads gigabytes."),
  "GET /api/update": { write: "reads", phone: "refused", why: "The version, and whether there is a newer one." },
  "POST /api/update/check": computerOnly("It contacts the site that this copy came from."),
  "POST /api/update/start": computerOnly("It stops Wavesmith for a few minutes and installs programs."),
};

type Handler = (req: Request, ctx: { params: Promise<Record<string, string | string[]>> }) => Response | Promise<Response>;
const METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];

/** Every route file below app/, also one that is not under app/api, with what it answers to. */
async function routes(): Promise<Map<string, Handler>> {
  const found = new Map<string, Handler>();
  for (const name of fs.readdirSync("app", { recursive: true, encoding: "utf8" })) {
    if (!/(^|\/)route\.[jt]sx?$/.test(name)) continue;
    const handlers = (await import(path.resolve("app", name))) as Record<string, Handler>;
    for (const method of METHODS) {
      if (handlers[method]) found.set(`${method} /${path.dirname(name)}`, handlers[method]);
    }
  }
  return found;
}

const SONG = "route-decisions-song";
const address = (route: string) =>
  `http://127.0.0.1:3000${route.split(" ")[1]!.replace("[...path]", "none.wav").replace("[id]", SONG)}`;

function request(route: string, from: "mac" | "phone" | "stranger", { app = true, origin = "http://127.0.0.1:3000", type = "application/json" } = {}): NextRequest {
  const method = route.split(" ")[0]!;
  const headers = new Headers({ host: "127.0.0.1:3000", [PEER_HEADER]: from === "mac" ? "127.0.0.1" : "100.64.0.8" });
  if (from === "phone") headers.set(GATEWAY_SECRET_HEADER, gatewaySecret());
  const writes = method !== "GET";
  if (writes) {
    headers.set("origin", origin);
    if (app) headers.set(WAVESMITH_REQUEST_HEADER, "1");
    if (type) headers.set("content-type", type);
  }
  return new NextRequest(address(route), { method, headers, ...(writes && method !== "DELETE" ? { body: "{}" } : {}) });
}

const answer = (handler: Handler, req: Request) =>
  handler(req, { params: Promise.resolve({ id: SONG, path: ["none.wav"] }) });

/** Nothing of these may reach a phone. */
const hidden = [process.cwd(), os.homedir(), env.dataDir, fs.realpathSync(env.dataDir), path.basename(process.cwd())];

describe("every route", () => {
  it("every route has a recorded decision on its write guard and on a paired phone", async () => {
    expect([...(await routes()).keys()].sort()).toEqual(Object.keys(DECISIONS).sort());
    for (const [route, decision] of Object.entries(DECISIONS)) {
      expect(decision.why.length, route).toBeGreaterThan(20);
      // A method that can change something is never recorded as one that only reads.
      expect(decision.write, route).toBe(route.startsWith("GET ") ? "reads" : "guarded");
    }
  });

  it("every route is closed to a stranger, and every write to a page that is not the app", () => {
    for (const [route, { write }] of Object.entries(DECISIONS)) {
      expect(proxy(request(route, "mac")).status, route).toBe(200);
      expect(proxy(request(route, "phone")).status, route).toBe(200);
      expect(proxy(request(route, "stranger")).status, route).toBe(403);
      if (write === "reads") continue;
      expect(proxy(request(route, "mac", { app: false })).status, route).toBe(403);
      expect(proxy(request(route, "phone", { app: false })).status, route).toBe(403);
      expect(proxy(request(route, "mac", { origin: "https://elsewhere.example" })).status, route).toBe(403);
      if (!route.startsWith("DELETE ")) expect(proxy(request(route, "mac", { type: "text/plain" })).status, route).toBe(403);
    }
  });

  it("every route answers a paired phone as its decision says", async () => {
    const handlers = await routes();
    for (const [route, { phone }] of Object.entries(DECISIONS)) {
      const status = (await answer(handlers.get(route)!, request(route, "phone"))).status;
      if (phone === "refused") expect(status, route).toBe(403);
      else expect(status, route).not.toBe(403);
    }
  });
});

describe("a paired phone is shown no folder", () => {
  const original = process.env.PATH;
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ws-routes-"));
  afterAll(() => {
    process.env.PATH = original;
    fs.rmSync(bin, { recursive: true, force: true });
  });

  function makeSong() {
    db.delete(schema.songs).run();
    const folder = path.join(env.audioDir, SONG);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "take.wav"), "not a wav");
    db.insert(schema.songs)
      .values({ id: SONG, title: "Song", prompt: "x", audioPath: `${SONG}/take.wav`, createdAt: Date.now(), artSeed: SONG, variationGroupId: SONG, model: "test" })
      .run();
    for (const stemName of ["vocals", "drums", "bass", "other"] as const) {
      fs.writeFileSync(path.join(folder, `${stemName}.wav`), "part");
      db.insert(schema.stems).values({ id: `${SONG}-${stemName}`, songId: SONG, stemName, path: `${SONG}/${stemName}.wav`, createdAt: Date.now() }).run();
    }
    return folder;
  }

  it("a phone is shown no folder by any route that it may read", async () => {
    makeSong();
    const handlers = await routes();
    for (const [route, { write, phone }] of Object.entries(DECISIONS)) {
      if (write !== "reads" || phone === "refused") continue;
      const text = await (await answer(handlers.get(route)!, request(route, "phone"))).text();
      for (const folder of hidden) expect(text.includes(folder), `${route} shows ${folder}`).toBe(false);
    }
  });

  it("a phone is shown no folder when a download fails, and the computer is told where", async () => {
    const folder = makeSong();
    // Says what it was given, as ffmpeg does, and fails.
    fs.writeFileSync(path.join(bin, "ffmpeg"), '#!/bin/sh\necho "Error opening input: $*" >&2\nexit 1\n', { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${original}`;
    // A folder where the ZIP file is to be.
    fs.rmSync(path.join(folder, "stems.zip"), { force: true });
    fs.mkdirSync(path.join(folder, "stems.zip"));
    const handlers = await routes();
    for (const [route, query] of [["GET /api/songs/[id]/download", "?format=mp3"], ["GET /api/songs/[id]/stems/download", ""]] as const) {
      const failed = async (from: "mac" | "phone") => {
        const base = request(route, from);
        const response = await answer(handlers.get(route)!, new NextRequest(base.url + query, { headers: base.headers }));
        expect(response.status, route).toBe(500);
        return ((await response.json()) as { error: string }).error;
      };
      expect(await failed("mac"), route).toContain(env.audioDir);
      const text = await failed("phone");
      expect(text, route).toContain("the data folder/audio/");
      for (const name of hidden) expect(text, route).not.toContain(name);
    }
  });

  it("a phone is shown no folder that is not one of Wavesmith's own either", () => {
    const text = hideFolders(`No such file: '/Volumes/Disk/a b' /private/var/folders/x/y.wav (/home/ada/x). Then: ${setupCommand()}`);
    expect(text).not.toMatch(/Volumes|private|ada/);
    expect(text).toContain("./scripts/install.sh (on the computer, in Wavesmith's folder)");
  });

  it("the end of a program's output is cut at a line, so that no folder is cut in two", () => {
    const line = `Error opening ${env.audioDir}/${"x".repeat(60)}.wav`;
    expect(lastOutput(`first line of all\n${line}\n`, 80)).toBe(line);
    expect(lastOutput(`${"y".repeat(100)}\nshort\n${"z".repeat(20)}`, 40)).toBe(`short\n${"z".repeat(20)}`);
    expect(lastOutput("all of it\n", 400)).toBe("all of it");
  });
});
