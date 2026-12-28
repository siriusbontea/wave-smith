/** What the page decides about an update by itself (lib/client/update.ts). e2e/updates.spec.ts has the card. */
import { beforeEach, expect, it, vi } from "vitest";

const kept = new Map<string, string>();
const reload = vi.fn();
beforeEach(() => {
  kept.clear();
  reload.mockClear();
  vi.resetModules();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.stubGlobal("window", { location: { reload } });
  return () => vi.unstubAllGlobals();
});

it("loads again only when the build changed, and once for each", async () => {
  const page = await import("@/lib/client/update");
  // The first that answers is the one it came from. In development there is none.
  expect([page.loadAgainFor(null), page.loadAgainFor("one"), page.loadAgainFor("one")]).toEqual([false, false, false]);
  expect(page.loadAgainFor("two")).toBe(true);
  expect(page.loadAgainFor("two")).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
  // A tab that keeps nothing would load for ever.
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
  expect(page.loadAgainFor("three")).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a refused update is shown once: what the command noted of that click is no news", async () => {
  const { isNews } = await import("@/lib/client/update");
  const page = { seenBefore: 50, waited: null, openedAt: 100, refused: { from: 0, to: 0 }, answeredAt: null };
  expect(isNews({ startedAt: 210, endedAt: 220 }, page)).toBe(true);
  expect(isNews({ startedAt: 210, endedAt: 220 }, { ...page, refused: { from: 200, to: 230 } })).toBe(false);
  // Another one after that click, or before it.
  for (const startedAt of [190, 240]) expect(isNews({ startedAt, endedAt: startedAt + 5 }, { ...page, refused: { from: 200, to: 230 } })).toBe(true);
  expect(isNews({ startedAt: 210, endedAt: 220 }, { ...page, answeredAt: 221 })).toBe(false);
  expect(isNews({ startedAt: 40, endedAt: 45 }, page)).toBe(false);
  expect(isNews({ startedAt: 40, endedAt: 45 }, { ...page, waited: 44 })).toBe(true);
});
