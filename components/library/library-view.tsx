/**
 * components/library/library-view.tsx — the Library page body (spec §9.3).
 * Grid/list toggle, search + tag filter, favorites filter, variation grouping
 * (takes from one Forge click cluster together), export/import. Polls /api/songs
 * so a forge in progress shows up when it lands.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import { Grid2x2, List, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { SongCard } from "@/components/library/song-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchSongs, importLibrary, type SongView } from "@/lib/client/api";
import { cn } from "@/lib/utils";

/** How many grid columns a set of takes spans (never more than the grid has). */
const GROUP_SPAN: Record<number, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-2 sm:col-span-3",
  4: "col-span-2 sm:col-span-3 md:col-span-4",
};

export function LibraryView() {
  const { data: songs, refetch } = useQuery({
    queryKey: ["songs"],
    queryFn: ({ signal }) => fetchSongs(signal),
  });
  const [view, setView] = useState<"grid" | "list">("grid");
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of songs ?? []) for (const t of s.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([t]) => t);
  }, [songs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (songs ?? []).filter((s) => {
      if (favoritesOnly && !s.favorite) return false;
      if (activeTag && !s.tags.includes(activeTag)) return false;
      if (q && !s.title.toLowerCase().includes(q) && !s.prompt.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [songs, search, activeTag, favoritesOnly]);

  // Group by variationGroupId, preserving newest-first order of first appearance.
  const groups = useMemo(() => {
    const map = new Map<string, SongView[]>();
    for (const s of filtered) {
      const arr = map.get(s.variationGroupId);
      if (arr) arr.push(s);
      else map.set(s.variationGroupId, [s]);
    }
    return [...map.values()];
  }, [filtered]);

  async function onImportFile(file: File) {
    try {
      const json: unknown = JSON.parse(await file.text());
      const { imported, missingAudio } = await importLibrary(json);
      await refetch();
      toast.success(`Brought in ${imported} ${imported === 1 ? "song" : "songs"}`, {
        description: missingAudio
          ? `${missingAudio} of them have no audio yet — copy their files into your songs folder (Settings → Your files).`
          : undefined,
      });
    } catch (err) {
      toast.error("Couldn't read that file", {
        description: err instanceof Error ? err.message : "It does not look like a Wavesmith song list.",
      });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          data-testid="library-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search your songs"
          placeholder="Search by title or description…"
          className="h-9 max-w-xs"
        />
        <Button
          variant={favoritesOnly ? "default" : "outline"}
          size="sm"
          onClick={() => setFavoritesOnly((v) => !v)}
          aria-pressed={favoritesOnly}
        >
          Favourites only
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <a href="/api/library/export" download>
            <Button variant="outline" size="sm" title="Save a list of your songs and their details as one file (audio not included)">
              Export list
            </Button>
          </a>
          <Button
            variant="outline"
            size="sm"
            title="Bring in a song list you exported earlier"
            onClick={() => fileInput.current?.click()}
          >
            <Upload className="size-4" /> Import list
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImportFile(f);
              e.target.value = "";
            }}
          />
          <div className="flex rounded-md border">
            <button
              type="button"
              onClick={() => setView("grid")}
              aria-label="Show as a grid"
              title="Show as a grid"
              aria-pressed={view === "grid"}
              className={cn("p-2", view === "grid" && "bg-accent")}
            >
              <Grid2x2 className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setView("list")}
              aria-label="Show as a list"
              title="Show as a list"
              aria-pressed={view === "list"}
              className={cn("p-2", view === "list" && "bg-accent")}
            >
              <List className="size-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Tag filter */}
      {allTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {allTags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setActiveTag((cur) => (cur === t ? null : t))}
              aria-pressed={activeTag === t}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs",
                activeTag === t ? "bg-primary text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {/* Content */}
      {!songs ? (
        <p className="py-16 text-center text-muted-foreground">Loading…</p>
      ) : groups.length === 0 ? (
        <div className="py-16 text-center text-muted-foreground" data-testid="library-empty">
          {songs.length === 0 ? (
            <>
              Your songs will appear here.{" "}
              <Link href="/" className="underline underline-offset-2">
                Make your first one
              </Link>
              .
            </>
          ) : (
            "No songs match. Clear the search or the filters above to see everything."
          )}
        </div>
      ) : (
        view === "grid" ? (
          // One shared grid: a set of takes sits side by side under its label
          // and single songs fill the remaining columns, instead of every idea
          // starting a row of its own and leaving most of it empty.
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4">
            {groups.map((group) => (
              <div
                key={group[0]!.variationGroupId}
                className={cn("grid grid-cols-subgrid content-start gap-y-2", GROUP_SPAN[Math.min(group.length, 4)])}
              >
                {/* Always present, so cards line up whether or not there is a label. */}
                <p className="col-span-full h-4 text-xs font-medium text-muted-foreground">
                  {group.length > 1 ? `${group.length} takes of the same idea` : null}
                </p>
                {group.map((song) => (
                  <SongCard key={song.id} song={song} view={view} />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {groups.map((group) => (
              <div key={group[0]!.variationGroupId} className="flex flex-col gap-2">
                {group.length > 1 && (
                  <p className="text-xs font-medium text-muted-foreground">
                    {group.length} takes of the same idea
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  {group.map((song) => (
                    <SongCard key={song.id} song={song} view={view} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
