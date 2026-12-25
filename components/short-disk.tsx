/**
 * components/short-disk.tsx — said beside a button that makes a song on this
 * computer, when the startup disk may be too full for it (lib/setup/memory-room.ts).
 * It only warns. The button works as always.
 */
"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchHealth } from "@/lib/client/api";
import {
  DISK_ROOM_GB,
  ENGINE_PEAK_GB,
  LOADED_ROOM_GB,
  LOADED_SONG_DISK_GB,
  LONGER_DISK_GB,
  LONGER_ROOM_GB,
  SONG_DISK_GB,
} from "@/lib/setup/room-limits";

export function ShortDiskWarning({ need, button }: { need: "song" | "longer"; button: string }) {
  const { data } = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 10_000,
  });
  const short = data?.shortDisk;
  if (!short || (need === "song" && !short.forSong)) return null;
  // With the models loaded, a song needs less than the first one after a start.
  const loaded = data?.engine.modelsInitialized === true;
  const [took, room] =
    need === "longer"
      ? [`up to ${LONGER_DISK_GB} GB`, LONGER_ROOM_GB]
      : loaded
        ? [`up to ${LOADED_SONG_DISK_GB} GB more`, LOADED_ROOM_GB]
        : [`up to ${SONG_DISK_GB} GB`, DISK_ROOM_GB];
  return (
    <p
      role="status"
      data-testid="short-disk"
      className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm"
    >
      {short.freeGb === undefined
        ? "The computer that makes the songs is short of free space on its startup disk."
        : `The startup disk has ${short.freeGb} GB free, and this computer has ${short.memoryGb} GB of memory.`}{" "}
      Making a song used up to {ENGINE_PEAK_GB} GB of memory in our tests on one Mac, and the part that did not fit took{" "}
      {took} of that disk for a while. A disk that fills up can stop every program. Close large programs there and free
      some space first. We suggest {room} GB free. You can still press {button}.
    </p>
  );
}
