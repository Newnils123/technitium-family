import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (folder: string, extension: string): string => readdirSync(join(root, folder)).filter((f) => f.endsWith(extension) && f !== "french.js").map((f) => readFileSync(join(root, folder, f), "utf8")).join("\n");
const strings = (code: string, pattern: RegExp): string[] => [...code.matchAll(pattern)].map((m) => JSON.parse(`"${m[1]}"`) as string);
const { FRENCH: French } = (await import(join(root, "web/french.js"))) as { FRENCH: Record<string, string> };

/** Read when something is wrong with a file or a request, never on a page in normal use. */
const TECHNICAL = [/network \{network\}/, /has no https address/, /two profiles have/];

test("every text shown on the page exists in French, with the same placeholders", () => {
  const web = read("web", ".js");
  const catalog = ["lists", "templates"].flatMap((f) => JSON.parse(readFileSync(join(root, `config/${f}.json`), "utf8")) as Record<string, string>[]);
  const shown = [
    ...strings(web, /\bt\("((?:[^"\\]|\\.)+)"/g),
    ...strings(web, /\? t\([^)]*\) : t\("((?:[^"\\]|\\.)+)"/g),
    ...[...web.matchAll(/\bcount\([^"]*"([^"]+)", "([^"]+)"\)/g)].flatMap((m) => [m[1] ?? "", m[2] ?? ""]),
    ...strings(read("src", ".ts"), /(?:InputError\(|template: )"((?:[^"\\]|\\.)+)"/g),
    ...catalog.flatMap((x) => [x["category"], x["description"]]).filter((x) => x !== undefined),
  ].filter((x) => !TECHNICAL.some((p) => p.test(x)));
  assert.ok(shown.length > 200);
  // Brand names are the same in both languages.
  assert.deepEqual([...new Set(shown)].filter((x) => !(x in French)), []);
  const holes = (x: string): string => (x.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [english, french] of Object.entries(French)) assert.equal(holes(french), holes(english), english);
});
