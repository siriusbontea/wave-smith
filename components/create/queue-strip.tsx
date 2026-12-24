/**
 * components/create/queue-strip.tsx — the inline queue strip (spec §9.2).
 *
 * Polls GET /api/jobs at 1 s while any job is active, 5 s otherwise (spec §3:
 * polling, not SSE). Shows queued position, running progress + stage, and
 * terminal results. Fires a toast exactly once per completion by tracking
 * which terminal job ids have already been announced. A forge with a hosted
 * engine can be stopped here, and one that saved fewer songs than were asked
 * for reads as a warning: neither done nor failed.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fetchJobs, stopJob, type JobView } from "@/lib/client/api";
import { reportActionError } from "@/lib/client/report-error";

const HIDDEN_JOBS_KEY = "wavesmith.hiddenJobs";
const HIDDEN_EVENT = "wavesmith-hidden-jobs";

function hiddenJobsSnapshot(): string {
  return localStorage.getItem(HIDDEN_JOBS_KEY) ?? "";
}

function subscribeHiddenJobs(onChange: () => void): () => void {
  window.addEventListener(HIDDEN_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(HIDDEN_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function rememberHidden(ids: string[]): void {
  let current = new Set<string>();
  try {
    const raw = hiddenJobsSnapshot();
    if (raw) current = new Set(JSON.parse(raw) as string[]);
  } catch {
    current = new Set();
  }
  for (const id of ids) current.add(id);
  localStorage.setItem(HIDDEN_JOBS_KEY, JSON.stringify([...current]));
  window.dispatchEvent(new Event(HIDDEN_EVENT));
}

const ACTIVE = new Set(["queued", "running"]);

/** Why a hosted forge saved only some of its songs. */
function shortfall(job: JobView): string | null {
  const { result } = job;
  if (job.status !== "succeeded" || !result || !("songIds" in result) || result.demoUnchanged) return null;
  return result.message ?? null;
}

/** Something to know about a job that went well. */
function noteOf(job: JobView): string | null {
  const { result } = job;
  return job.status === "succeeded" && result && "songIds" in result ? (result.note ?? null) : null;
}

export function QueueStrip() {
  const { data: jobs } = useQuery({
    queryKey: ["jobs"],
    queryFn: ({ signal }) => fetchJobs(signal),
    refetchInterval: (query) =>
      (query.state.data ?? []).some((j) => ACTIVE.has(j.status)) ? 1000 : 5000,
  });

  // Toast once per finished job. Seeded lazily with the first fetch so a page
  // load doesn't re-announce history.
  const announcedRef = useRef<Set<string> | null>(null);
  const hiddenRaw = useSyncExternalStore(subscribeHiddenJobs, hiddenJobsSnapshot, () => "");
  const hidden = useMemo(() => {
    if (!hiddenRaw) return new Set<string>();
    try {
      return new Set(JSON.parse(hiddenRaw) as string[]);
    } catch {
      return new Set<string>();
    }
  }, [hiddenRaw]);
  useEffect(() => {
    if (!jobs) return;
    if (announcedRef.current === null) {
      announcedRef.current = new Set(
        jobs.filter((j) => !ACTIVE.has(j.status)).map((j) => j.id),
      );
      return;
    }
    for (const job of jobs) {
      if (ACTIVE.has(job.status) || announcedRef.current.has(job.id)) continue;
      announcedRef.current.add(job.id);
      if (job.status === "succeeded") {
        if (job.result && "demoUnchanged" in job.result && job.result.demoUnchanged) {
          toast("Demo mode did not change the audio", {
            description: "The sample clip stays the same, so nothing new was saved.",
          });
        } else if (job.type === "generate" && job.result && "songIds" in job.result) {
          const count = job.result.songIds.length;
          const noun = job.editKind === "repaint" ? "section" : job.editKind === "extend" ? "extension" : count === 1 ? "take" : "takes";
          const openHref = job.result.songIds[0]
            ? `/library/${job.result.songIds[0]}`
            : "/library";
          const missing = shortfall(job);
          const title = job.editKind ? `Saved a new ${noun}` : `Forged ${count} ${noun}`;
          const show = missing ? toast.warning : toast.success;
          show(missing ? "Only some songs were made" : title, {
            description: missing ?? noteOf(job) ?? undefined,
            action: {
              label: "Open",
              onClick: () => {
                window.location.href = openHref;
              },
            },
          });
        } else if (job.type === "stems") {
          toast.success("Parts are ready");
        } else if (job.type === "midi") {
          toast.success("Notes file is ready");
        } else if (job.type === "align") {
          toast.success("Lyrics timed");
        }
      } else {
        toast.error("Didn't finish", { description: job.error ?? undefined });
      }
    }
  }, [jobs]);

  // Pure display rule (no clock math in render): every active job, plus the
  // two most recent finished ones for context. /api/jobs is already newest-first.
  const all = (jobs ?? []).filter((job) => !hidden.has(job.id));
  const finished = all.filter((job) => !ACTIVE.has(job.status));
  const visible = [
    ...all.filter((j) => ACTIVE.has(j.status)),
    ...finished.slice(0, 2),
  ];
  if (visible.length === 0) return null;

  // Queue positions in RUN order (worker drains oldest-first; the API returns
  // newest-first) — without the sort, the next job to run would show the
  // highest position.
  const queuedIds = all
    .filter((j) => j.status === "queued")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((j) => j.id);

  return (
    <div data-testid="queue-strip" className="flex flex-col gap-2">
      {finished.length > 0 ? (
        <div className="flex justify-end">
          <button
            type="button"
            className="min-h-6 text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => rememberHidden(finished.map((job) => job.id))}
          >
            Clear finished
          </button>
        </div>
      ) : null}
      {visible.map((job) => (
        <JobRow key={job.id} job={job} queuePosition={queuedIds.indexOf(job.id) + 1} />
      ))}
    </div>
  );
}

function JobRow({ job, queuePosition }: { job: JobView; queuePosition: number }) {
  const pct = Math.round((job.progress ?? 0) * 100);
  const missing = shortfall(job);
  return (
    <div
      data-testid={`job-${job.status}`}
      className="rounded-lg border bg-card px-4 py-3 text-sm"
    >
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {job.label ?? "Job"}
      </p>
      {job.status === "queued" && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">Queued (position {queuePosition})…</span>
          {job.canStop ? <StopButton id={job.id} /> : null}
        </div>
      )}
      {job.status === "running" && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-4">
            <span className="truncate text-muted-foreground">{job.stage ?? "Working…"}</span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar"
            aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          {job.canStop ? (
            <div className="flex justify-end">
              <StopButton id={job.id} />
            </div>
          ) : null}
        </div>
      )}
      {job.status === "succeeded" && job.type === "generate" && job.result && "songIds" in job.result && (
        <span className={missing ? "text-amber-700 dark:text-amber-400" : undefined} data-testid={missing ? "job-partial" : undefined}>
          {missing ?? `Done — ${job.result.songIds.length} ${job.result.songIds.length === 1 ? "take" : "takes"}.`}{" "}
          <Link href="/library" className="underline underline-offset-2">
            Open in Library
          </Link>
        </span>
      )}
      {noteOf(job) ? <p className="mt-1 text-muted-foreground">{noteOf(job)}</p> : null}
      {job.status === "succeeded" && job.type === "stems" && (
        <span>Parts are ready — open the song to listen.</span>
      )}
      {job.status === "succeeded" && job.type === "midi" && (
        <span>Notes file is ready — open the song to download it.</span>
      )}
      {job.status === "succeeded" && job.type === "align" && (
        <span>Lyrics timed — section cuts follow those words.</span>
      )}
      {job.status === "failed" && (
        <span className="text-destructive">{job.error ?? "Forge failed"}</span>
      )}
    </div>
  );
}

/** Songs that are finished stay. The job's own message says what may still be charged. */
function StopButton({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => stopJob(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
    onError: (err) => reportActionError("Couldn't stop it", err),
  });
  return (
    <Button
      variant="outline"
      size="sm"
      data-testid="job-stop"
      disabled={stop.isPending || stop.isSuccess}
      onClick={() => stop.mutate()}
    >
      {stop.isPending || stop.isSuccess ? "Stopping…" : "Stop"}
    </Button>
  );
}
