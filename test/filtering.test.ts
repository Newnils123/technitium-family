import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { emptyState } from "../src/state.ts";
import { buildView, sameBlocking, reconcile } from "../src/filtering.ts";
import { loadLists, loadTemplates } from "../src/lists.ts";
import * as changes from "../src/changes.ts";
import { newGroup } from "../src/profiles.ts";

const NIGHT = new Date("2026-12-21T23:00:00");
const DAY = new Date("2026-12-21T12:00:00");
const LIST = { name: "Ads", url: "https://example.org/ads.txt", format: "adblock" as const };
const TEMPLATE = { key: "games", name: "No games", description: "", lists: [LIST.url], categories: ["Games"] };

function start(): changes.Draft {
  const config = {
    networkGroupMap: { "10.0.1.0/24": "Lou", "0.0.0.0/0": "Unknown" },
    localEndPointGroupMap: {},
    groups: ["Lou", "Unknown"].map((name) => newGroup({ name, lists: [], filtering: true })),
  };
  const app = (id: string, catalog: string[]) => ({ id, name: id, category: "Games", catalog, extras: [] });
  return { config, state: { ...emptyState(), applications: [app("a", ["a.com", "shared.com"]), app("b", ["b.com", "shared.com"])] }, catalog: [LIST], templates: [TEMPLATE] };
}

const blocked = (d: changes.Draft, name = "Lou") => d.config.groups.find((g) => g.name === name)?.blocked;
const pass = (d: changes.Draft, now: Date): void => void Object.assign(d, reconcile(d.config, d.state, now));
const profile = (d: changes.Draft, edits: object, name = "Lou") => {
  const p = buildView(d.config, d.state, d.catalog, []).profiles.find((x) => x.name === name);
  changes.updateProfile(d, name, { ...p, ...edits });
};
const schedule = { name: "Night", active: true, profiles: ["Lou"], applications: ["b"], days: [], start: "21:00", end: "07:00" };

test("a schedule adds then removes its sites without touching the rest", () => {
  const d = start();
  profile(d, { applications: ["a"], blocked: ["manual.com"] });
  changes.saveSchedule(d, schedule);
  pass(d, NIGHT);
  assert.deepEqual(blocked(d), ["manual.com", "a.com", "b.com", "shared.com"]);
  assert.deepEqual(blocked(d, "Unknown"), []);
  pass(d, DAY);
  assert.deepEqual(blocked(d), ["manual.com", "a.com", "shared.com"]);
});

test("a site added by hand stays blocked once the application no longer is", () => {
  const d = start();
  profile(d, { applications: ["a"] });
  pass(d, DAY);
  profile(d, { blocked: ["a.com"] });
  profile(d, { applications: [] });
  pass(d, DAY);
  assert.deepEqual(blocked(d), ["a.com"]);
});

test("the fingerprint does not change when only the time does", () => {
  const d = start();
  changes.saveSchedule(d, schedule);
  pass(d, DAY);
  const before = buildView(d.config, d.state, [], []).version;
  const day = d.config;
  pass(d, NIGHT);
  assert.equal(buildView(d.config, d.state, [], []).version, before);
  assert.ok(!sameBlocking(day, d.config));
});

test("renaming a profile carries its networks, applications, schedules and SafeSearch", () => {
  const d = start();
  changes.saveSchedule(d, schedule);
  profile(d, { name: "Camille", safeSearch: true, applications: ["a"] });
  pass(d, NIGHT);
  assert.equal(d.config.networkGroupMap["10.0.1.0/24"], "Camille");
  assert.deepEqual(d.state.schedules[0]?.profiles, ["Camille"]);
  assert.deepEqual(blocked(d, "Camille"), ["a.com", "b.com", "shared.com"]);
  assert.deepEqual(d.state.safeSearch, ["Camille"]);
});

test("networks are normalized, named and never shared", () => {
  const d = start();
  profile(d, { networks: [{ address: "10.0.1.77/24", note: "Bedroom" }, { address: "10.0.9.5" }] });
  assert.equal(d.config.networkGroupMap["10.0.1.0/24"], "Lou");
  assert.equal(d.config.networkGroupMap["10.0.9.5/32"], "Lou");
  assert.deepEqual(d.state.notes, { "10.0.1.0/24": "Bedroom" });
  assert.throws(() => profile(d, { networks: [{ address: "10.0.9.5" }, { address: "0.0.0.0/0" }] }, "Unknown"), /Lou/);
  assert.throws(() => profile(d, { networks: [] }, "Unknown"), /unknown devices/);
});

test("an address known under another spelling is not assigned twice", () => {
  const d = start();
  d.config.networkGroupMap["10.0.9.5"] = "Lou";
  assert.throws(() => profile(d, { networks: [{ address: "0.0.0.0/0" }, { address: "10.0.9.5/32" }] }, "Unknown"), /Lou/);
  profile(d, { networks: [{ address: "10.0.9.5/32", note: "Tablet" }] });
  assert.deepEqual(d.config.networkGroupMap, { "0.0.0.0/0": "Unknown", "10.0.9.5": "Lou" });
});

test("a deleted profile frees its networks, except the one of unknown devices", () => {
  const d = start();
  changes.saveSchedule(d, schedule);
  assert.throws(() => changes.deleteProfile(d, "Unknown"), /unknown devices/);
  changes.deleteProfile(d, "Lou");
  assert.deepEqual(d.config.networkGroupMap, { "0.0.0.0/0": "Unknown" });
  assert.deepEqual(d.state.schedules, []);
});

test("only known lists can be turned on, and their own settings are kept", () => {
  const d = start();
  const tuned = { url: "https://example.org/hosts", blockAsNxDomain: false };
  Object.assign(d.config.groups[0] ?? {}, { blockListUrls: [tuned] });
  profile(d, { lists: [tuned.url, LIST.url] });
  assert.deepEqual(d.config.groups[0]?.["blockListUrls"], [tuned]);
  assert.deepEqual(d.config.groups[0]?.["adblockListUrls"], [LIST.url]);
  assert.throws(() => profile(d, { lists: ["https://elsewhere.org/x"] }), /unknown/);
  assert.throws(() => changes.addList(d, { name: "X", url: "http://example.org" }), /https/);
});

test("a group made by hand accepts pasted addresses and is deleted cleanly", () => {
  const d = start();
  changes.createApplication(d, { name: "Homework", extras: ["https://www.Example.com/page?x=1", "*.other.org"], profiles: ["Lou"] });
  const id = d.state.applications.at(-1)?.id ?? "";
  assert.deepEqual(d.state.applications.at(-1)?.extras, ["www.example.com", "other.org"]);
  changes.deleteApplication(d, id);
  assert.deepEqual(d.state.blocked["Lou"], []);
  assert.throws(() => changes.deleteApplication(d, "a"), /catalog/);
});

test("a template replaces lists and applications, not devices, sites and schedules", () => {
  const d = start();
  changes.saveSchedule(d, schedule);
  profile(d, { blocked: ["manual.com"], allowed: ["useful.com"] });
  changes.applyTemplate(d, "Lou", { template: "games" });
  const p = buildView(d.config, d.state, d.catalog, []).profiles[0];
  assert.deepEqual([p?.lists, p?.applications], [[LIST.url], ["a", "b"]]);
  assert.deepEqual([p?.blocked, p?.allowed, p?.networks.length, d.state.schedules.length], [["manual.com"], ["useful.com"], 1, 1]);
  changes.createProfile(d, { name: "New", template: "games" });
  changes.createProfile(d, { name: "Copy", copy: "New" });
  assert.deepEqual(d.state.blocked["Copy"], ["a", "b"]);
  assert.throws(() => changes.applyTemplate(d, "Lou", { template: "missing" }), /template/);
});

test("the catalogs shipped are consistent", () => {
  const folder = new URL("../config/", import.meta.url).pathname;
  const lists = loadLists(`${folder}lists.json`);
  const { categories } = JSON.parse(readFileSync(`${folder}applications.json`, "utf8")) as { categories: object };
  for (const x of loadTemplates(`${folder}templates.json`, lists)) for (const c of x.categories) assert.ok(c in categories, c);
  assert.equal(new Set(lists.map((l) => l.url)).size, lists.length);
});
