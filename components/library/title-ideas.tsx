/**
 * components/library/title-ideas.tsx — a few title ideas under the Title box on
 * the song page, from the writer chosen in Settings (/api/assist).
 *
 * An idea goes into the box only when it is picked, and Undo puts back the title
 * that was there before the first pick. Nothing is saved until Save changes.
 */
"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fetchHealth, isAbortError, suggestTitles } from "@/lib/client/api";
import { currentWriter } from "@/lib/client/writer";

export function TitleIdeas({
  title,
  prompt,
  lyrics,
  onPick,
}: {
  /** What is in the Title box now. */
  title: string;
  prompt: string;
  lyrics: string;
  onPick: (title: string) => void;
}) {
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    staleTime: 15_000,
  });
  const writer = currentWriter(health);
  const [picked, setPicked] = useState<{ before: string; idea: string } | null>(null);
  // A title typed by hand after a pick is not ours to put back.
  const undo = picked?.idea === title ? picked : null;

  // One click, one request, and none that nobody waits for (create-form.tsx).
  const asking = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      asking.current?.abort();
      asking.current = null;
    },
    [],
  );
  const ideas = useMutation({
    mutationFn: (stop: AbortController) => suggestTitles({ prompt, lyrics }, stop.signal),
    onSettled: (_result, _err, stop) => {
      if (asking.current === stop) asking.current = null;
    },
    onError: (err) => {
      if (!isAbortError(err)) toast.error("Couldn't suggest titles", { description: err.message });
    },
  });

  const canAsk = writer.available && Boolean(prompt.trim() || lyrics.trim());
  // Ideas and Undo stay when the writer goes away.
  if (!canAsk && !ideas.data) return null;

  return (
    <div className="grid gap-2" data-testid="title-ideas">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="suggest-titles"
          aria-describedby={writer.hosted ? "titles-send" : undefined}
          disabled={!canAsk || ideas.isPending}
          onClick={() => {
            if (asking.current) return;
            asking.current = new AbortController();
            ideas.mutate(asking.current);
          }}
        >
          {ideas.isPending ? "Thinking…" : "Suggest titles"}
        </Button>
        {undo ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              onPick(undo.before);
              setPicked(null);
              document.getElementById("title")?.focus();
            }}
          >
            Undo
          </Button>
        ) : null}
      </div>
      {writer.hosted ? (
        <p id="titles-send" className="text-xs text-muted-foreground" data-testid="titles-send">
          {`Suggest titles sends this song's description and lyrics to ${writer.hosted}, one request each time.`}
        </p>
      ) : null}
      <div role="status" className="grid gap-2 text-xs text-muted-foreground">
        {ideas.data ? (
          <>
            <p>
              {ideas.data.notice ? `${ideas.data.notice} ` : ""}Pick one to put it in the Title box. Save changes keeps it.
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Title ideas">
              {ideas.data.titles.map((idea) => (
                <Button
                  key={idea}
                  type="button"
                  variant="secondary"
                  size="sm"
                  dir="auto"
                  className="h-auto min-h-7 max-w-full py-1 whitespace-normal"
                  aria-pressed={title === idea}
                  onClick={() => {
                    if (idea === title) return;
                    setPicked({ before: undo?.before ?? title, idea });
                    onPick(idea);
                  }}
                >
                  {idea}
                </Button>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
