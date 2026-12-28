/**
 * lib/update/daily.ts — asks once a day whether there is a newer version, when somebody turned
 * that on in Settings (dailyUpdateCheck). Off until then. Nothing is installed. When there is a newer
 * version, its commits are read in a temporary folder that goes again (cli/origin.ts).
 *
 * A day counts from the last question that was answered, also when a person asked it, and also over a
 * restart. One without an answer is asked again after six hours, and nothing is said about it.
 */
import { checkForUpdates, dailyBlocked, dailyIsOn, questionIsDue, updateUnderWay } from "@/lib/update/service";

/** How often it looks whether a day has passed. That contacts nobody. */
const LOOK_MS = 10 * 60 * 1000;
/** After a start, the computer is busy enough. */
const FIRST_LOOK_MS = 60 * 1000;

/** True when it asked. */
export async function askIfDue(ask: () => Promise<unknown> = () => checkForUpdates({ byItself: true }), now = Date.now()): Promise<boolean> {
  try {
    if (!dailyIsOn() || dailyBlocked() !== null || updateUnderWay() || !questionIsDue(now)) return false;
    await ask();
    return true;
  } catch (error) {
    console.error("[updates] the daily question failed:", error);
    return false;
  }
}

const globalForTimer = globalThis as unknown as { __wavesmithDailyCheck?: boolean };

export function beginDailyCheck(): void {
  if (globalForTimer.__wavesmithDailyCheck) return;
  globalForTimer.__wavesmithDailyCheck = true;
  setTimeout(() => void askIfDue(), FIRST_LOOK_MS).unref();
  setInterval(() => void askIfDue(), LOOK_MS).unref();
}
