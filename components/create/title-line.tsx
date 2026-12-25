/**
 * components/create/title-line.tsx — the line under Create's title. It follows the
 * running app, not the one that was built: demo mode is a line in .env, and it can
 * change without a new build. Until the app has answered, the line is empty.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchHealth } from "@/lib/client/api";

export function TitleLine() {
  const { data } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
  });
  return (
    // The height of one line, so that nothing moves when the words arrive.
    <p className="mt-1 min-h-5 text-sm text-muted-foreground" data-testid="create-title-line">
      {data
        ? data.mockEngine
          ? "Demo mode plays a short sample clip. It does not generate a new song."
          : "Forge a full track, then open it in the library."
        : null}
    </p>
  );
}
