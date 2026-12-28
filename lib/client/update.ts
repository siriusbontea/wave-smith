/**
 * lib/client/update.ts — the browser's side of /api/update.
 *
 * An update stops the app, so for a while nobody answers. What the page must remember over that
 * time is kept in this browser: since when it waits for an update, and which outcomes it has
 * shown. Other tabs read the same, and a page that is loaded again goes on where it was. What only
 * one tab knows is kept for that tab: that it waited, so that it shows the outcome whatever another showed.
 */
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { withWavesmithHeaders } from "@/lib/client/api";
import type { UpdateView } from "@/lib/update/view";

const SINCE = "wavesmith.updatingSince";
const SEEN = "wavesmith.updateSeen";
const CHANGED = "wavesmith:updating";
/** Longer ago than this, it is not the update that keeps Wavesmith away. */
const FORGET_MS = 24 * 60 * 60 * 1000;

/** For a browser that keeps nothing. */
const memory = new Map<string, number>();

function read(key: string): number | null {
  try {
    return Number(localStorage.getItem(key)) || memory.get(key) || null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: number | null): void {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    // Then only this page knows.
  }
}

export function setUpdatingSince(since: number | null): void {
  if (read(SINCE) === since) return;
  write(SINCE, since);
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(changed: () => void): () => void {
  window.addEventListener("storage", changed);
  window.addEventListener(CHANGED, changed);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener(CHANGED, changed);
  };
}

const currentSince = () => {
  const since = read(SINCE);
  return since !== null && Date.now() - since < FORGET_MS ? since : null;
};

/** Since when an update is under way, or null. */
export function useUpdatingSince(): number | null {
  return useSyncExternalStore(subscribe, currentSince, () => null);
}

/** The start of the last update whose outcome was shown in this browser. */
export const lastSeenUpdate = () => read(SEEN) ?? 0;
export const markUpdateSeen = (startedAt: number) => write(SEEN, Math.max(startedAt, lastSeenUpdate()));

/** The time that this tab waits for an outcome from. It outlives a reload, and not the tab. */
const WAITED = "wavesmith.updateWaited";
/** The build that this tab was loaded again for. */
const LOADED_FOR = "wavesmith.updateLoadedFor";

function ofTab(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function keepInTab(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Then the outcome shows in the tab that looks first.
  }
}

export const waitedSince = () => Number(ofTab(WAITED)) || null;
export const setWaitedSince = (since: number | null) => keepInTab(WAITED, since === null ? null : String(since));

/** An outcome from before that is no news. */
const NEWS_MS = 24 * 60 * 60 * 1000;

/**
 * Whether how an update went is still to be shown on this page. `refused`: the click that started nothing, from
 * and to when. The command notes that as an update of its own, and the reason is below the button already.
 */
export function isNews(
  update: { startedAt: number; endedAt: number },
  page: { seenBefore: number; waited: number | null; openedAt: number; refused: { from: number; to: number }; answeredAt: number | null },
): boolean {
  const { startedAt, endedAt } = update;
  if (startedAt >= page.refused.from && startedAt <= page.refused.to) return false;
  // A newer answer says more than an outcome from before it.
  if (page.answeredAt !== null && page.answeredAt > endedAt) return false;
  return (startedAt > page.seenBefore || (page.waited !== null && endedAt >= page.waited)) && page.openedAt - endedAt < NEWS_MS;
}

/** The build that this page came from: the one that answered first. */
let pageBuild: string | null = null;
export function notePageBuild(build: string | null | undefined): void {
  pageBuild ??= build ?? null;
}

/**
 * Loads the page again when another build answers than the one it came from, once for each. False when
 * nothing has to be loaded: what a person has typed on Settings and not saved would be lost.
 */
export function loadAgainFor(build: string | null): boolean {
  notePageBuild(build);
  if (build === null || build === pageBuild || ofTab(LOADED_FOR) === build) return false;
  keepInTab(LOADED_FOR, build);
  // A browser that keeps nothing would load it for ever.
  if (ofTab(LOADED_FOR) !== build) return false;
  window.location.reload();
  return true;
}

/** A click that started nothing, with the reason (lib/update/words.ts). */
export class UpdateRefused extends Error {
  readonly refusal: { name: string; message: string };
  constructor(text: string, refusal: { name: string; message: string }) {
    super(text);
    this.refusal = refusal;
  }
}

async function send(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url, withWavesmithHeaders({ cache: "no-store", ...init })).catch(() => {
    throw new Error("Couldn't reach Wavesmith. Is it still running?");
  });
  const body = (await res.json().catch(() => null)) as { error?: string; refusal?: { name: string; message: string } } | null;
  if (body?.refusal) throw new UpdateRefused(body.error ?? "", body.refusal);
  if (!res.ok || !body) throw new Error(body?.error ?? "That did not work.");
  return body;
}

const post = (url: string) => send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });

export const checkForUpdates = async () => (await post("/api/update/check")) as UpdateView;
export const startUpdate = async () => void (await post("/api/update/start"));

export const UPDATE_KEY = ["update"];

/** Every second while something is under way, also when nobody answers. */
export function useUpdateView(waiting: boolean) {
  return useQuery({
    queryKey: UPDATE_KEY,
    queryFn: async () => (await send("/api/update")) as UpdateView,
    refetchInterval: (query) => (waiting || query.state.data?.running || query.state.data?.checking ? 1000 : 10_000),
    // Wavesmith is on this computer, so it is asked without a connection too.
    networkMode: "always",
    retry: false,
  });
}
