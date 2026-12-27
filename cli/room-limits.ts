/**
 * cli/room-limits.ts — the figures behind what Wavesmith says about memory
 * and disk space. This is their only definition: the check behind the page and
 * `wavesmith doctor` (memory-room.ts), the rule for the writing model
 * (lib/setup/recommend.ts) and the pages all import them. No Node imports, so the browser can read this file too.
 *
 * All were measured on one Mac with 32 GB and the Standard planning model
 * (docs/ENGINE_NOTES.md §9a). One unit throughout: 1 GB of memory or free space
 * is 1024³ bytes here, as macOS counts memory. Only download sizes are shown in
 * thousand millions, as sold.
 */
export const GB = 1024 ** 3;

/** The memory of the Mac these figures come from. */
export const TESTED_MAC_GB = 32;

/** The engine with its models loaded, between songs (23.1 measured). */
export const ENGINE_REST_GB = 23;
/** The engine for some seconds while it turns a song into sound (36.8 measured). */
export const ENGINE_PEAK_GB = 37;

/** The most free space one 30-second song took: from 43 to 13 GB, a song that finished. */
export const SONG_DISK_GB = 30;
/** Kept free for the system. Our guess. */
export const SPARE_DISK_GB = 10;
/** Wanted before a song whose models still have to be loaded. */
export const DISK_ROOM_GB = SONG_DISK_GB + SPARE_DISK_GB;

/**
 * The most that two takes of 30 seconds took when the models were loaded already. Less than
 * the first song, because most of the swap is taken by then. Free space at the start and at
 * the lowest, 2026-12-24, default settings: 27 to 24, 26 to 23 and 24 to 18 GB, all finished.
 * (155 to 145 was seen too, with ACESTEP_MLX_VAE_CHUNK=192, which is not our default.)
 */
export const LOADED_SONG_DISK_GB = 6;
/** Wanted before such a song. One that began with 17 GB went below 12 and was stopped; the one that began with 24 finished. Between them, 20 is our choice. */
export const LOADED_ROOM_GB = 20;

/** What 15 more seconds took in the one run that finished (free space 168 to 143 GB). */
export const LONGER_DISK_GB = 25;
/**
 * Wanted before Make it longer. More than for a song, although it took less in that
 * run: one that began with 41 GB free was stopped at 17 GB, before its peak.
 */
export const LONGER_ROOM_GB = 45;
