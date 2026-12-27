/**
 * lib/setup/memory-room.ts — is there room on the disk for a song made here? For the
 * app. Server only. One check (cli/memory-room.ts) for the app and `wavesmith doctor`.
 */
export { forPhone, readShortDisk, shortDisk, type ShortDisk } from "../../cli/memory-room.ts";
