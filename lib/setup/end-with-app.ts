/**
 * lib/setup/end-with-app.ts — a download ends when the app does.
 *
 * Next turns SIGTERM and SIGINT into a normal exit. SIGHUP (the terminal window was
 * closed) would end Node at once, without its "exit" event, and leave the downloader
 * running. So SIGHUP becomes a normal exit here. After kill -9 nothing can run: the
 * lock file in lib/setup/downloads.ts covers that.
 *
 * No "@/" imports: the test runs this file in a process of its own.
 */
const globalForHook = globalThis as unknown as { __wavesmithEndHook?: boolean };

/** To a process group: uv and the Python it started. */
export function signalGroup(pid: number | null | undefined, signal: NodeJS.Signals): void {
  if (!pid || pid < 2) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone.
  }
}

export function endWithApp(groupPid: () => number | null): void {
  if (globalForHook.__wavesmithEndHook) return;
  globalForHook.__wavesmithEndHook = true;
  process.on("exit", () => signalGroup(groupPid(), "SIGKILL"));
  // 128 + 1, as a shell reports an end by SIGHUP.
  process.on("SIGHUP", () => process.exit(129));
}
