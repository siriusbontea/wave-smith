/**
 * components/setup/model-download.tsx — a "Download" button that turns into a
 * progress bar. Used for both downloads the setup screen offers (a writing
 * model through Ollama, a planning model for the music engine).
 *
 * Progress is polled once a second while a download runs (AGENTS.md: polling,
 * not SSE) and survives leaving the page — the download belongs to the app,
 * not to this component.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { fetchDownload, startDownload, type DownloadKind } from "@/lib/client/setup";

function gb(bytes: number): string {
  return (bytes / 1e9).toFixed(1);
}

export function ModelDownload({
  kind,
  model,
  sizeGb,
  label = "Download",
  onDone,
}: {
  kind: DownloadKind;
  model: string;
  /** Listed download size, shown before progress is known. */
  sizeGb: number;
  label?: string;
  /** Called once when the download finishes. */
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const key = ["download", kind, model];
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchDownload(kind, model, signal),
    refetchInterval: (q) => (q.state.data?.state === "running" ? 1000 : false),
  });
  const start = useMutation({
    mutationFn: () => startDownload(kind, model),
    onSuccess: (progress) => queryClient.setQueryData(key, progress),
  });

  // Announce completion once, when a download that was running finishes.
  const state = data?.state ?? "idle";
  const wasRunning = useRef(false);
  useEffect(() => {
    if (state === "running") wasRunning.current = true;
    if (state === "done" && wasRunning.current) {
      wasRunning.current = false;
      onDone?.();
    }
  }, [state, onDone]);

  if (state === "running" && data) {
    const known = data.totalBytes > 0;
    const pct = known ? Math.min(100, Math.round((data.completedBytes / data.totalBytes) * 100)) : null;
    return (
      <div className="flex min-w-56 flex-col gap-1.5" data-testid={`download-progress-${kind}`}>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="truncate text-muted-foreground">
            {known ? `${gb(data.completedBytes)} of ${gb(data.totalBytes)} GB` : (data.stage ?? "Starting…")}
          </span>
          {pct !== null ? <span className="tabular-nums">{pct}%</span> : null}
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label={`Downloading ${model}`}
          aria-valuemin={0}
          aria-valuemax={100}
          {...(pct !== null ? { "aria-valuenow": pct } : {})}
        >
          <div
            className={pct === null ? "h-full w-1/3 animate-pulse bg-primary" : "h-full bg-primary transition-all"}
            style={pct !== null ? { width: `${pct}%` } : undefined}
          />
        </div>
        <p className="text-xs text-muted-foreground">You can keep using Wavesmith while this downloads.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div>
        <Button
          variant="outline"
          data-testid={`download-${kind}`}
          disabled={start.isPending}
          onClick={() => start.mutate()}
        >
          {state === "failed" ? "Try the download again" : `${label} (${sizeGb} GB)`}
        </Button>
      </div>
      {state === "failed" && data?.error ? <p className="text-sm text-destructive">{data.error}</p> : null}
      {start.isError ? <p className="text-sm text-destructive">{start.error.message}</p> : null}
    </div>
  );
}
