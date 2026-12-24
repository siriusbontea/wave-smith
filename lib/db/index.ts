/**
 * lib/db/index.ts — the app's single SQLite connection (better-sqlite3 + Drizzle).
 *
 * Flow: first import opens the database under DATA_DIR, enables WAL for
 * concurrent reads during generation writes, applies pending migrations
 * (idempotent), and caches the client on globalThis — the same trick the queue
 * worker uses (spec §8) so Next.js dev-mode HMR never opens duplicate handles.
 */
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import { env } from "@/lib/env";
import * as schema from "@/db/schema";

type DB = BetterSQLite3Database<typeof schema>;

const globalForDb = globalThis as unknown as { __wavesmithDb?: DB };

function createDb(): DB {
  // Paths resolve against process.cwd(): this module must only be imported
  // from request-time server code with the app started from the project root
  // (all scripts/* do). Fail loudly if that invariant is broken rather than
  // silently creating a database somewhere surprising.
  const migrationsFolder = path.resolve("db/migrations");
  if (!fs.existsSync(migrationsFolder)) {
    throw new Error(
      `db/migrations not found at ${migrationsFolder} — start Wavesmith from ` +
        `the project root (or set DATA_DIR to an absolute path).`,
    );
  }
  fs.mkdirSync(path.dirname(env.dbPath), { recursive: true });
  return withSetupLock(`${env.dbPath}.setup.lock`, () => {
    const sqlite = new Database(env.dbPath);
    // Wait for a competing writer instead of failing straight away.
    sqlite.pragma("busy_timeout = 5000");
    sqlite.pragma("journal_mode = WAL"); // readers don't block the queue worker's writes
    sqlite.pragma("foreign_keys = ON"); // stems.song_id cascade relies on this
    const database = drizzle(sqlite, { schema });
    // Idempotent: applies only migrations not yet recorded in __drizzle_migrations.
    migrate(database, { migrationsFolder });
    return database;
  });
}

/**
 * Serialise first-time setup across PROCESSES. `next build` imports this
 * module in a dozen workers at once; on a fresh checkout they all found an
 * empty database, all tried to create the schema, and all but one crashed
 * ("database is locked" / "table already exists"). Drizzle checks for pending
 * migrations before it opens its transaction, so SQLite's own locking cannot
 * close that gap — a lock directory can (mkdir is atomic).
 *
 * A lock older than STALE_MS is taken to be left over from a crashed process.
 */
const STALE_MS = 60_000;
const WAIT_MS = 30_000;

function withSetupLock<T>(lockDir: string, run: () => T): T {
  const deadline = Date.now() + WAIT_MS;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      try {
        if (Date.now() - fs.statSync(lockDir).mtimeMs > STALE_MS) {
          fs.rmdirSync(lockDir);
          continue;
        }
      } catch {
        continue; // the holder released it between our two calls — retry now
      }
      if (Date.now() > deadline) {
        throw new Error(
          `Timed out waiting for another Wavesmith process to finish setting up the database ` +
            `(${lockDir}). If nothing else is running, delete that folder and start again.`,
        );
      }
      Atomics.wait(pause, 0, 0, 40); // synchronous sleep; this path runs once per process
    }
  }
  try {
    return run();
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

export const db: DB = globalForDb.__wavesmithDb ?? createDb();
globalForDb.__wavesmithDb = db;

export { schema };
