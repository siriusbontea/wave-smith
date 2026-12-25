/** Settings' "Last song took": this computer's own time, or nothing. */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/lib/db";
import { lastGeneration } from "@/lib/queue/stats";

const T0 = 1_700_000_000_000;

function song(model: string, durationS: number | null = 30): string {
  const id = randomUUID();
  db.insert(schema.songs)
    .values({ id, title: "Rain", prompt: "rain", tags: "[]", model, variationGroupId: id, audioPath: `${id}/take.mp3`, artSeed: "a", durationS, createdAt: T0 })
    .run();
  return id;
}

/** A job that waited 100 s in the queue and then took `tookS`. */
function job(finishedAt: number, tookS: number, songIds: string[], payload: Record<string, unknown> = { variations: songIds.length }, status: "succeeded" | "failed" = "succeeded") {
  const startedAt = finishedAt - tookS * 1000;
  db.insert(schema.jobs)
    .values({ id: randomUUID(), type: "generate", status, payload: JSON.stringify(payload), result: JSON.stringify({ songIds }), createdAt: startedAt - 100_000, startedAt, finishedAt })
    .run();
}

beforeEach(() => {
  db.delete(schema.jobs).run();
  db.delete(schema.songs).run();
});

describe("how long the last song took here", () => {
  it("is the newest finished job, without the time it waited", () => {
    job(T0, 200, [song("acestep-v15-turbo")]);
    job(T0 + 1_000_000, 92, [song("acestep-v15-turbo"), song("acestep-v15-turbo")]);
    expect(lastGeneration()).toEqual({ seconds: 92, takes: 2, songSeconds: 30 });
  });

  it("passes over what says nothing about this computer", () => {
    job(T0, 90, [song("acestep-v15-turbo")]);
    job(T0 + 1e6, 2, [song("mock")]);
    job(T0 + 2e6, 40, [song("acestep-v15-turbo")], { variations: 1, edit: { action: "repaint" } });
    job(T0 + 3e6, 50, [song("acestep-v15-turbo")], { variations: 2 });
    job(T0 + 4e6, 60, [randomUUID()]);
    job(T0 + 5e6, 70, [song("acestep-v15-turbo")], { variations: 1 }, "failed");
    job(T0 + 6e6, 80, [song("acestep-v15-turbo", null)]);
    expect(lastGeneration()?.seconds).toBe(90);
  });

  it("is empty when only demo clips were made", () => {
    job(T0, 2, [song("mock")]);
    expect(lastGeneration()).toBeNull();
  });
});
