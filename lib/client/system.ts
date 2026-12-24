/**
 * lib/client/system.ts — the browser's side of /api/system: what this computer
 * is, its models, and the running download. Polled: every second while a
 * download runs, every five seconds otherwise.
 *
 * GET can take seconds while the music engine is busy. So the answer to a click
 * goes into the page at once, and a GET that began before the click is dropped:
 * it would put the old state back.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { withWavesmithHeaders } from "@/lib/client/api";
import type { DownloadView, PlanningLoad, SystemReport } from "@/lib/setup/recommend";

const KEY = ["system"];

async function send(url: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(url, withWavesmithHeaders({ cache: "no-store", ...init })).catch(() => {
    throw new Error("Couldn't reach Wavesmith. Is it still running?");
  });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok || !body) throw new Error(body?.error ?? "That did not work.");
  return body;
}

export function useSystem() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await send("/api/system", {})) as SystemReport,
    refetchInterval: (query) => (query.state.data?.download?.state === "running" ? 1000 : 5000),
    retry: 1,
  });
}

export type SystemChange =
  | { choose: { planningModel: string } | { writerModel: string } }
  | { download: { action: "cancel" } | ({ action: "start" | "remove" } & ({ planningModel: string } | { writerModel: string })) };

/** PATCH /api/system says what is loaded next, or which writer was chosen; the download route how the download stands. */
interface ChangeAnswer {
  next?: PlanningLoad;
  chosen?: string;
  download?: DownloadView | null;
}

function withAnswer(report: SystemReport, answer: ChangeAnswer): SystemReport {
  return {
    ...report,
    planning: answer.next ? { ...report.planning, next: answer.next } : report.planning,
    writer: answer.chosen ? { ...report.writer, chosen: answer.chosen } : report.writer,
    download: answer.download === undefined ? report.download : answer.download,
  };
}

export function useSystemChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: SystemChange) => {
      const [url, method, body] =
        "choose" in change
          ? (["/api/system", "PATCH", change.choose] as const)
          : (["/api/system/download", "POST", change.download] as const);
      const init = { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
      return (await send(url, init)) as ChangeAnswer;
    },
    onSuccess: async (answer) => {
      await queryClient.cancelQueries({ queryKey: KEY });
      queryClient.setQueryData<SystemReport>(KEY, (report) => report && withAnswer(report, answer));
    },
    onError: (err) => toast.error("Couldn't do that", { description: err.message }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["health"] });
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  });
}
