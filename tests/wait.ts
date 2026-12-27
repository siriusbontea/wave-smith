/**
 * tests/wait.ts — wait until something is true. Vitest's own limit is one second,
 * which a busy computer can use up while the code is right. The limit here only
 * ends a test that hangs: a check that holds goes on at once.
 */
import { vi } from "vitest";

export const PATIENCE_MS = 20_000;

export function waitFor<T>(check: () => T | Promise<T>): Promise<T> {
  return vi.waitFor(check, { timeout: PATIENCE_MS, interval: 25 });
}
