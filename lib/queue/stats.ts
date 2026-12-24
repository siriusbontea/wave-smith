/**
 * lib/queue/stats.ts — how long the last song actually took on this machine.
 *
 * Settings used to print a fixed "~22.4s per 30s song" — a number measured
 * once on one computer and wrong everywhere else. This reads the real thing
 * from the jobs table: the most recent finished forge, how long it ran, and
 * how much music came out of it.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";

export interface LastGenerationStats {
  /** Wall-clock seconds from the job starting to its songs being saved. */
  seconds: number;
  /** Number of takes the forge produced. */
  takes: number;
  /** Length of one take in seconds, when the engine reported it. */
  songSeconds: number | null;
  finishedAt: number;
}

export function lastGenerationStats(): LastGenerationStats | null {
  const job = db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.type, "generate"), eq(schema.jobs.status, "succeeded")))
    .orderBy(desc(schema.jobs.finishedAt))
    .limit(1)
    .get();
  if (!job || job.startedAt == null || job.finishedAt == null) return null;

  let songIds: string[] = [];
  try {
    const result = JSON.parse(job.result ?? "{}") as { songIds?: unknown };
    if (Array.isArray(result.songIds)) {
      songIds = result.songIds.filter((v): v is string => typeof v === "string");
    }
  } catch {
    songIds = [];
  }
  // Songs may have been deleted since; the job row still tells the truth about
  // how many takes were made.
  const rows = songIds.length
    ? db.select().from(schema.songs).where(inArray(schema.songs.id, songIds)).all()
    : [];
  const lengths = rows.map((r) => r.durationS).filter((d): d is number => d != null && d > 0);

  return {
    seconds: Math.max(0, (job.finishedAt - job.startedAt) / 1000),
    takes: songIds.length,
    songSeconds: lengths.length ? Math.max(...lengths) : null,
    finishedAt: job.finishedAt,
  };
}
