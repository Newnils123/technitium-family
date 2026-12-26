import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfiguration, isNetwork, readConfiguration } from "../src/configuration.ts";

const lists = { pub: "https://example.org/pub.txt" };

test("the example is valid and blocks nothing by schedule", () => {
  const c = readConfiguration(new URL("../config/profiles.example.json", import.meta.url).pathname);
  assert.equal(c.profiles.length, 4);
  assert.ok(c.schedules.every((h) => !h.active));
});

test("networks follow the notation of Technitium", () => {
  for (const r of ["10.0.0.0/24", "0.0.0.0/0", "[::]/0", "[fd00::]/8"]) assert.ok(isNetwork(r), r);
  for (const r of ["10.0.0.0", "10.0.0.0/33", "::/0", "[10.0.0.0]/8", "300.0.0.0/8"]) assert.ok(!isNetwork(r), r);
});

test("configuration errors are refused", () => {
  const cases: [unknown, RegExp][] = [
    [{ lists, profiles: [{ name: "A", lists: ["missing"] }] }, /missing/],
    [{ lists: { pub: "http://example.org" }, profiles: [{ name: "A", lists: ["pub"] }] }, /https/],
    [{ profiles: [{ name: "A" }, { name: "A" }] }, /same name/],
    [{ profiles: [{ name: "A", networks: ["10.0.0.0/24"] }, { name: "B", networks: ["10.0.0.0/24"] }] }, /two profiles/],
    [{ profiles: [{ name: "A" }], schedules: [{ name: "H", profiles: ["B"], applications: [], start: "21:00", end: "07:00" }] }, /unknown/],
    [{ profiles: [{ name: "A" }], schedules: [{ name: "H", profiles: ["A"], applications: [], start: "25:00", end: "07:00" }] }, /times/],
  ];
  for (const [raw, message] of cases) assert.throws(() => parseConfiguration(raw), message);
});
