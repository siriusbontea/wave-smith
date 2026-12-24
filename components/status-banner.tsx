/**
 * components/status-banner.tsx — the honesty banner under the header
 * (spec §9.1). Driven by /api/health; hidden when everything is ready.
 *
 *   app unreachable      → say so, and what to do
 *   hosted engine issue  → the service's reason (missing key…) + Settings link
 *   local engine offline → how to get it running
 *   local engine loading → the one-time warm-up message with elapsed time
 *
 * Written for someone who makes music, not software: no command names, no
 * addresses. The Guide's troubleshooting section carries the technical detail.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchHealth } from "@/lib/client/api";

const LINK = "font-medium underline underline-offset-2";

export function StatusBanner() {
  const { data, isError, isLoading } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 3000,
    retry: 2,
  });
  const state = data?.engine.state;

  // Elapsed-time display for the indeterminate "starting" state. All clock
  // reads and state updates happen asynchronously inside the effect (render
  // purity + no sync setState in effects).
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (state !== "starting") return;
    const startedAt = Date.now();
    const update = () => setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    const t0 = setTimeout(update, 0); // async initial tick (resets any stale value)
    const t = setInterval(update, 1000);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
    };
  }, [state]);

  if (isError) {
    return (
      <div role="status" data-testid="status-banner" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">Wavesmith has stopped responding.</span> Quit it and start it again.
        Your songs are safe — they are saved as they are made.
      </div>
    );
  }

  if (isLoading || !data || state === "ready") return null;

  const hosted = data.engine.provider && data.engine.provider !== "local" && data.engine.provider !== "mock";

  if (state === "offline" && hosted) {
    return (
      <div role="status" data-testid="status-banner" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">The music service isn&apos;t ready.</span>{" "}
        {data.engine.problem ?? "It could not be reached."}{" "}
        <Link href="/settings" className={LINK}>
          Open Settings
        </Link>{" "}
        to fix it or switch back to the engine on this computer.
      </div>
    );
  }

  if (state === "offline") {
    return (
      <div role="status" data-testid="status-banner" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
        <span className="font-medium">The music engine isn&apos;t running.</span> Quit Wavesmith and start it
        again — the engine starts with it. You can still browse and play your Library.{" "}
        <Link href="/guide#troubleshooting" className={LINK}>
          Still stuck?
        </Link>
      </div>
    );
  }

  return (
    <div role="status" data-testid="status-banner" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm">
      <span className="font-medium">The music engine is warming up…</span> This takes about a minute. The
      very first start also downloads several GB of models, once.
      <span className="text-muted-foreground"> ({elapsed}s so far)</span>
      {elapsed >= 90 ? (
        <span className="mt-1 block text-muted-foreground">
          Taking a while? You can press <strong>Forge</strong> anyway — your song waits in line and starts as
          soon as the engine is ready. Splitting stems and exporting MIDI work in the meantime.
        </span>
      ) : null}
    </div>
  );
}
