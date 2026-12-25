/**
 * lib/queue/stats.ts — how long the last song took on this computer.
 *
 * Read from the finished jobs, so it is this computer's own figure and not one from
 * the README. Only new songs made by the engine here count: no hosted engine, no
 * demo clip, no edit of a song, and no job that ended with fewer songs than asked.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { hostedEngineOfSong } from "@/lib/engine/hosted-catalog";

export interface LastGeneration {
  /** From the start of the job until its songs were saved. Waiting for other jobs is not in it. */
  seconds: number;
  takes: number;
  /** The length of one take. */
  songSeconds: number;
}

const LOOK_BACK = 20;
/** What demo mode writes as the model of its clip (lib/engine/mock.ts). */
const MOCK_MODEL = "mock";

export function lastGeneration(): LastGeneration | null {
  const jobs = db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "generate"), eq(schema.jobs.status, "succeeded")))
    .orderBy(desc(schema.jobs.finishedAt))
    .limit(LOOK_BACK)
    .all();
  for (const job of jobs) {
    if (job.startedAt == null || job.finishedAt == null || job.finishedAt <= job.startedAt) continue;
    const { edit, variations } = read<{ edit: unknown; variations: number }>(job.payload);
    const { songIds } = read<{ songIds: string[] }>(job.result);
    if (edit || !Array.isArray(songIds) || songIds.length === 0 || songIds.length !== variations) continue;
    const songs = db.select().from(schema.songs).where(inArray(schema.songs.id, songIds)).all();
    // A deleted song can't say how long it was, nor who made it.
    if (songs.length !== songIds.length || songs.some((song) => !song.durationS)) continue;
    if (songs.some((song) => song.model === MOCK_MODEL || hostedEngineOfSong(song.model))) continue;
    return {
      seconds: (job.finishedAt - job.startedAt) / 1000,
      takes: songs.length,
      songSeconds: Math.max(...songs.map((song) => song.durationS!)),
    };
  }
  return null;
}

function read<T>(json: string | null): Partial<T> {
  try {
    return (JSON.parse(json ?? "{}") as Partial<T> | null) ?? {};
  } catch {
    return {};
  }
}
