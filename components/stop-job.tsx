/**
 * components/stop-job.tsx — Stop for one job, or why there is no Stop.
 * A hosted engine can be stopped at any time. This computer's engine has no
 * request that gives up a song it has begun, so there Stop works only while the
 * job waits or models load.
 */
"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { stopJob, type JobView } from "@/lib/client/api";
import { reportActionError } from "@/lib/client/report-error";

/** Songs that are finished stay. The job's own message says what may still be charged. */
export function StopJob({ job }: { job: JobView }) {
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => stopJob(job.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
    onError: (err) => reportActionError("Couldn't stop it", err),
  });
  if (!job.canStop) {
    if (job.type !== "generate" || job.status !== "running") return null;
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="job-no-stop">
        Can&apos;t be stopped now
        <InfoTip about="stopping a song">
          The music engine on this computer has no way to give up a song it has begun. You can stop a song while it waits
          or while the models load.
        </InfoTip>
      </span>
    );
  }
  return (
    <Button
      type="button"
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
