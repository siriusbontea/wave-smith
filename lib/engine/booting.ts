/**
 * lib/engine/booting.ts — "not running" or "not up yet"?
 *
 * Both look the same from here: nothing answers on the engine's port. The engine
 * loads its Python packages before it opens that port. That takes some seconds,
 * and the first time after an installation it took over two minutes on a slow
 * disk. "Restart Wavesmith" is then wrong advice: it starts the wait again.
 *
 * Whoever starts the engine beside the app (cli/supervise.ts, scripts/start.sh,
 * scripts/dev.sh) gives its process id in WAVESMITH_ENGINE_PID. While that process
 * lives and has never answered, it is on its way.
 */

/** An engine that needs longer than this is stuck. */
export const BOOT_LIMIT_MS = 15 * 60 * 1000;

const ANSWERED = Symbol.for("wavesmith.engineAnswered");
const shared = globalThis as { [ANSWERED]?: boolean };

export function noteEngineAnswered(): void {
  shared[ANSWERED] = true;
}

/** `upMs`: how long this app has been running. It is started together with the engine. */
export function engineBooting(baseUrl: string, upMs = process.uptime() * 1000): boolean {
  if (shared[ANSWERED] || upMs > BOOT_LIMIT_MS) return false;
  // The launchers start it there. An engine at another address is not theirs.
  if (new URL(baseUrl).port !== "8001") return false;
  const pid = Number(process.env.WAVESMITH_ENGINE_PID);
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
