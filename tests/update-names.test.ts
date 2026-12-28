/**
 * Every name that wavesmith update can give, and what the card in Settings and the menu bar app say for it.
 */
import { expect, it } from "vitest";
import { unfinished, UNFINISHED } from "../cli/built-from.ts";
import { menuWords } from "../cli/menu-words.ts";
import { fakeIo } from "./fake-cli-io";
import { FAILED, menuText, UPDATE_NAMES, type FailedStep } from "@/cli/update-names";
import type { BlockedName } from "@/lib/update/view";
import { BLOCKED, isKnown, refusalWords, sentence } from "@/lib/update/words";

/** Something to type, a word for the file it is in, or advice that nobody should need. */
const NOT_PLAIN = /\bwavesmith [a-z-]+\b|\bkill\b|Control-C|Terminal|\bgit\b|\bcd \b|\.\/scripts|Fix:|\.env|data\/|pnpm|lsof|restart (this|the) computer|undefined/;

/** Real words of the command (cli/run.ts and cli/running-copy.ts) that name what to type. */
const RAW = "Process 4321 looks like it.\nFix: if you know that it is Wavesmith, end it: kill 4321\nIf it runs in a Terminal window, press Control-C there.";

it("the card has a sentence for every name the command can give, without a line to type in it", () => {
  const said = new Set<string>();
  for (const name of UPDATE_NAMES) {
    expect(isKnown(name)).toBe(true);
    for (const status of ["refused", "failed", "cannot"] as const) {
      const { plain, command } = sentence({ status, name, message: RAW });
      expect(plain.join(" ").length, name).toBeGreaterThan(15);
      expect(plain.join("\n"), name).not.toMatch(NOT_PLAIN);
      expect(plain, name).not.toEqual(sentence({ status, name: "no such name", message: RAW }).plain);
      // The command's own words are all there, for the closed line.
      expect(command, name).toEqual(RAW.split("\n"));
    }
    said.add(sentence({ status: "failed", name, message: "" }).plain.join());
  }
  // Each its own.
  expect(said.size).toBe(UPDATE_NAMES.length);
  for (const step of Object.keys(FAILED) as FailedStep[]) {
    const [first = ""] = sentence({ status: "went-back", name: "went-back-running", failed: step, message: "" }).plain;
    expect(first).toBe(`The update did not work. ${FAILED[step]} Wavesmith is as it was before, and it is running again.`);
  }
  for (const [name, { says }] of Object.entries(BLOCKED)) {
    expect(says, name).not.toMatch(NOT_PLAIN);
    expect(refusalWords({ name, message: "" }).plain.join(), name).not.toMatch(NOT_PLAIN);
  }
  expect(Object.keys(BLOCKED)).toContain("setup-unsure" satisfies BlockedName);
});

it("a failed update, and a refusal, names a next step in plain view", () => {
  const over = ["newer", "up-to-date", "updated", "updated-running", "restarted"];
  // These have a button beside them.
  const button = UPDATE_NAMES.filter((name) => name.startsWith("unfinished-"));
  for (const name of UPDATE_NAMES) {
    if (over.includes(name) || (button as string[]).includes(name)) continue;
    expect(sentence({ status: "failed", name, message: "" }).plain, name).toHaveLength(2);
  }
});

it("a name the card does not know gets a general sentence, and never the command's own words", () => {
  for (const status of ["current", "newer", "unfinished", "cannot", "no-answer", "updated", "went-back", "failed", "refused", "cut-short"] as const) {
    for (const name of ["from-next-year", "", "constructor", null]) {
      const { plain } = sentence({ status, name, message: RAW, failed: "build" });
      expect(plain.join(" ").length, status).toBeGreaterThan(15);
      expect(plain.join("\n"), status).not.toMatch(NOT_PLAIN);
      expect(plain.join("\n"), status).not.toContain("4321");
    }
  }
});

it("the menu bar app names the items of its menu, for every name and in what the other commands say", () => {
  for (const name of UPDATE_NAMES) {
    expect(menuText(name), name).not.toMatch(NOT_PLAIN);
    expect(menuText(name, "build"), name).toContain("The update did not work. The new version could not be built. ");
  }
  expect(menuText("updated")).toBe("Wavesmith is updated.\nTo start it, choose Start in this menu.");
  for (const [from, to] of [
    ["Wavesmith is not running.\nTo start it: wavesmith start\n", "Wavesmith is not running.\nTo start it: choose Start in this menu\n"],
    ["When the song is done, run: wavesmith start\nTo end it now, and lose that song: wavesmith stop\n", "When the song is done, choose Start in this menu\nTo end it now, and lose that song: choose Stop in this menu\n"],
    ["Fix: wait a moment, then run wavesmith status\n", "Fix: wait a moment, then choose Status in this menu\n"],
    ["Fix: wavesmith stop, then: wavesmith start\n", "Fix: choose Stop in this menu, then Start\n"],
    ["The last update did not finish. To finish it: wavesmith update\n", "The last update did not finish. To finish it: choose Check for Updates… in this menu\n"],
    // Nothing in the menu shows these.
    ["see why: wavesmith logs\n", "see why: wavesmith logs\n"],
    ["Couldn't run /Users/ada/wavesmith start.sh", "Couldn't run /Users/ada/wavesmith start.sh"],
  ] as const) {
    expect(menuWords(from)).toBe(to);
  }
});

it("an update that did not finish has a name and words for Terminal", () => {
  expect(unfinished(fakeIo({ hasKeptBuild: () => true }))).toBe("unfinished-update");
  expect(Object.keys(UNFINISHED).every(isKnown)).toBe(true);
});
