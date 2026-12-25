/**
 * lib/setup/room-limits.ts — the figures about memory and disk space, for the app.
 * They are defined once, in cli/room-limits.ts, because `wavesmith doctor` uses them
 * too and the command can't read files of lib/. No Node imports, so a page may use them.
 */
export * from "../../cli/room-limits.ts";
