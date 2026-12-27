/**
 * The warning before a song when the startup disk is short: who gets it, with
 * which figures, and who does not.
 */
import fs from "node:fs";
import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as healthGET } from "@/app/api/health/route";
import { env } from "@/lib/env";
import { readShortDisk, shortDisk } from "@/lib/setup/memory-room";
import * as limits from "@/lib/setup/room-limits";
import { GATEWAY_SECRET_HEADER, PEER_HEADER } from "@/lib/phone/headers";
import { gatewaySecret } from "@/lib/phone/secret";

const GB = 1024 ** 3;
const platform = process.platform;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(process, "platform", { value: platform });
  env.MOCK_ENGINE = true;
});

const mac = () => new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000", [PEER_HEADER]: "127.0.0.1" } });
const phone = () => new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000", [GATEWAY_SECRET_HEADER]: gatewaySecret() } });
const told = async (req?: Request) => ((await (await healthGET(req)).json()) as { shortDisk: unknown }).shortDisk;

function computer(memoryGb: number, freeGb: number) {
  vi.spyOn(os, "totalmem").mockReturnValue(memoryGb * GB);
  return vi
    .spyOn(fs, "statfsSync")
    .mockReturnValue({ bavail: freeGb * 1024, bsize: 1024 ** 2 } as unknown as ReturnType<typeof fs.statfsSync>);
}

describe("the startup disk", () => {
  it("a warning with both figures when the startup disk is short and memory is below the peak", () => {
    expect(shortDisk(32, 39.6, false)).toEqual({ memoryGb: 32, freeGb: 39, forSong: true });
    expect(shortDisk(32, 40, false)).toMatchObject({ forSong: false });
    expect(shortDisk(32, 45, false)).toBeNull();
    expect(shortDisk(64, 5, false)).toBeNull();
    // Nobody can say where swap is.
    expect(shortDisk(16, null, false)).toBeNull();
  });

  it("with the models loaded, a startup disk is short later for a song, but not for making one longer", () => {
    expect(shortDisk(32, 25, true)).toMatchObject({ forSong: false });
    expect(shortDisk(32, 20, true)).toMatchObject({ forSong: false });
    expect(shortDisk(32, 19, true)).toMatchObject({ forSong: true });
    expect(shortDisk(32, 14, true)).toMatchObject({ forSong: true });
  });

  it.runIf(platform === "darwin")("looks at the disk where macOS writes its swap files", () => {
    const statfs = computer(16, 12);
    expect(readShortDisk(false)).toEqual({ memoryGb: 16, freeGb: 12, forSong: true });
    expect(String(statfs.mock.calls[0]![0])).toMatch(/^\/.*[^/]$/);
  });

  it("says nothing on Linux, where swap has a fixed size", () => {
    computer(16, 3);
    Object.defineProperty(process, "platform", { value: "linux" });
    expect(readShortDisk(false)).toBeNull();
  });

  it.runIf(platform === "darwin")("health tells the page that the startup disk is short, but not in demo mode", async () => {
    computer(32, 20);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("nothing answers")));
    expect(await told(mac())).toBeNull();
    env.MOCK_ENGINE = false;
    expect(await told(mac())).toMatchObject({ memoryGb: 32, freeGb: 20 });
  });

  it.runIf(platform === "darwin")("a phone is told only whether the computer is short of room, without figures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("nothing answers")));
    env.MOCK_ENGINE = false;
    computer(32, 10);
    expect(await told(phone())).toEqual({ forSong: true });
    expect(await told(undefined)).toEqual({ forSong: true });
    computer(32, 42);
    expect(await told(phone())).toEqual({ forSong: false });
    computer(32, 200);
    expect(await told(phone())).toBeNull();
  });

  it("one definition of the limits: no other file repeats them, and the sums are right", () => {
    expect([limits.ENGINE_PEAK_GB, limits.DISK_ROOM_GB, limits.LOADED_ROOM_GB, limits.LONGER_ROOM_GB]).toEqual([37, 40, 20, 45]);
    for (const file of ["components/short-disk.tsx", "components/library/section-editor.tsx", "cli/memory-room.ts", "cli/doctor.ts", "lib/setup/recommend.ts"]) {
      const source = fs.readFileSync(file, "utf8");
      expect(source, file).toMatch(/from "(@\/lib\/setup|\.)\/room-limits(\.ts)?"/);
      // Code and page text, without comments.
      expect(source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""), file).not.toMatch(/\b(10|15|20|23|25|30|37|40|45) GB\b|\b37e9\b|_GB = (?!4;)\d/);
    }
  });
});
