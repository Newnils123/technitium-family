import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "../src/diagnosis.ts";
import { emptyState } from "../src/state.ts";
import { search, indexList, parents } from "../src/list-index.ts";
import * as changes from "../src/changes.ts";
import { newGroup } from "../src/profiles.ts";
import { profileOf } from "../src/networks.ts";

const ADS = { name: "Ads", url: "https://example.org/ads.txt", format: "adblock" as const, category: "Advertising" };
const DAY = new Date("2026-12-21T12:00:00");
const NIGHT = new Date("2026-12-21T23:00:00");

function profile(changes: object = {}) {
  return { ...newGroup({ name: "Lou", lists: [ADS.url], filtering: true }), ...changes };
}

function explain(domain: string, g = profile(), state = emptyState(), at = DAY) {
  const index = indexList("! title\n||ads.com^\n@@||good.ads.com^\n", "adblock");
  return judge(domain, g, state, new Map([[ADS.url, ADS]]), new Map([[ADS.url, index]]), at);
}

test("lit les deux formats de lists comme Technitium", () => {
  const adblock = indexList("[Adblock]\r\n||a.com^\r\n||b.com\n||c.com^$third-party\n||d.com^$all\n||e.com/ads^\n@@||f.com^", "adblock");
  const found = (d: string) => search(adblock.blocked, [d]) !== undefined;
  assert.deepEqual(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"].map(found), [true, true, false, true, false, false]);
  assert.equal(search(adblock.allowed, ["f.com"]), "f.com");
  const hosts = indexList("# title\n0.0.0.0 a.com # note\nb.com\n*.c.com\n127.0.0.1 localhost", "domains").blocked;
  assert.deepEqual(["a.com", "b.com", "c.com", "localhost"].map((d) => search(hosts, [d])), ["a.com", "b.com", "c.com", undefined]);
});

test("a blocked parent blocks its subdomains, not its neighbours", () => {
  assert.deepEqual(parents("a.b.com"), ["a.b.com", "b.com", "com"]);
  assert.deepEqual(explain("x.y.ads.com").reasons, [{ kind: "list", name: "Ads", category: "Advertising", domain: "ads.com" }]);
  assert.equal(explain("myads.com").outcome, "free");
});

test("an allowed site comes before everything, and so does a list exception", () => {
  assert.equal(explain("ads.com", profile({ allowed: ["ads.com"], blocked: ["ads.com"] })).outcome, "allowed");
  assert.equal(explain("good.ads.com").outcome, "allowed");
  assert.equal(explain("ads.com", profile({ enableBlocking: false })).outcome, "unfiltered");
});

test("tells sites, applications and schedules apart", () => {
  const app = { id: "v", name: "Video", category: "Video", catalog: ["video.com"], extras: [] };
  const h = { id: "h", name: "Night", active: true, profiles: ["Lou"], applications: ["v"], days: [], start: "21:00", end: "07:00" };
  const kinds = (state: object, at: Date, g = profile()) => explain("cdn.video.com", g, { ...emptyState(), applications: [app], ...state }, at).reasons.map((r) => r.kind);
  assert.deepEqual(kinds({ blocked: { Lou: ["v"] } }, DAY), ["application"]);
  assert.deepEqual(kinds({ schedules: [h] }, NIGHT), ["schedule"]);
  assert.deepEqual(kinds({ schedules: [h] }, DAY), []);
  const placed = profile({ blocked: ["video.com"] });
  assert.deepEqual(kinds({ blocked: { Lou: ["v"] }, applied: { Lou: ["video.com"] } }, DAY, placed), ["application"]);
  assert.deepEqual(kinds({}, DAY, placed), ["site"]);
});

test("an unreachable list is reported", () => {
  const v = judge("ads.com", profile(), emptyState(), new Map([[ADS.url, ADS]]), new Map(), DAY);
  assert.deepEqual([v.outcome, v.unreadable], ["free", ["Ads"]]);
});

test("the most precise range gives the profile", () => {
  const map = { "0.0.0.0/0": "Unknown", "[::]/0": "Unknown", "10.0.1.0/24": "Lou", "10.0.1.7/32": "TV" };
  assert.deepEqual(["10.0.1.5", "10.0.1.7", "10.0.2.1", "::ffff:10.0.1.5", "fd00::1", "wrong"].map((a) => profileOf(a, map)), ["Lou", "TV", "Unknown", "Lou", "Unknown", undefined]);
});

test("allowing a site removes it from the sites blocked by hand, in each chosen profile", () => {
  const groups = ["Lou", "Max", "Zoe"].map((name) => ({ ...profile({ blocked: ["ads.com", "other.com"] }), name }));
  const t: changes.Draft = { config: { networkGroupMap: {}, groups }, state: emptyState(), catalog: [], templates: [] };
  changes.allowSite(t, { domain: "https://ads.com/page", profiles: ["Lou", "Max"] });
  changes.allowSite(t, { domain: "ads.com", profiles: ["Lou"] });
  assert.deepEqual(t.config.groups.map((g) => [g.allowed, g.blocked]), [[["ads.com"], ["other.com"]], [["ads.com"], ["other.com"]], [[], ["ads.com", "other.com"]]]);
  assert.throws(() => changes.allowSite(t, { domain: "ads.com", profiles: ["Missing"] }), /no longer exists/);
});
