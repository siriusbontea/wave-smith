/**
 * Nothing in the repository names a real person's home folder. Examples use made-up
 * names. Nor does it name a real external disk. The raw notes in docs/m0-raw once held the folder of the computer they were
 * taken on, so docs/ is read as well.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const PLACES = [
  ...["app", "cli", "components", "docs", "e2e", "lib", "macos", "public", "scripts", "tests", "db", ".cursor", ".github"],
  // Every file at the top, except a person's own settings (.env, .env.local), which are never in git.
  ...fs
    .readdirSync(".", { withFileTypes: true })
    .filter((entry) => entry.isFile() && (entry.name === ".env.example" || !entry.name.startsWith(".env")))
    .map((entry) => entry.name),
];
/** The people in our examples. */
const MADE_UP = new Set(["ada", "x", "you"]);
/** The disks in our examples: "Disk", "Big", and "My Disk", of which the pattern reads the first word. */
const MADE_UP_DISKS = new Set(["Disk", "Big", "My"]);
const TEXT = /\.(md|mdc|json|ts|tsx|mjs|sh|py|txt|yml|yaml|sql|css|svg|html|example|swift|plist)$/;

function files(place: string): string[] {
  const stat = fs.statSync(place, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isFile()) return [place];
  return fs
    .readdirSync(place, { recursive: true, encoding: "utf8" })
    .map((name) => path.join(place, name))
    .filter((name) => TEXT.test(name));
}

const homes = (text: string) => [...text.matchAll(/\/(?:Users|home)\/([A-Za-z0-9_][\w.-]*)/g)].map((match) => match[1]!);

const disks = (text: string) => [...text.matchAll(/\/Volumes\/([A-Za-z0-9_][\w.-]*)/g)].map((match) => match[1]!);

it("personal data: no home folder of a real person in code, tests or docs", () => {
  expect(homes('"/Users/someone/Wavesmith" and /home/other.name/x, not /home/ or ~/x')).toEqual(["someone", "other.name"]);
  expect(disks('"/Volumes/' + 'Someones-Disk/x", /Volumes/ and /Volumes/<name>')).toEqual(["Someones-Disk"]);
  const all = PLACES.flatMap(files);
  expect(all).toContain("next.config.ts");
  expect(all.some((file) => file.endsWith(".swift"))).toBe(true);
  for (const raw of ["api-surface", "docs-vs-source", "generate-params", "lm-planner", "models-runtime"]) {
    expect(all).toContain(path.join("docs", "m0-raw", `${raw}.json`));
  }
  const found = all
    .filter((file) => file !== path.join("tests", "personal-data.test.ts"))
    .filter((file) => {
      const text = fs.readFileSync(file, "utf8");
      return homes(text).some((name) => !MADE_UP.has(name)) || disks(text).some((name) => !MADE_UP_DISKS.has(name));
    });
  // The names of the files, not what is in them.
  expect([...new Set(found)]).toEqual([]);
});
