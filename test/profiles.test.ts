import assert from "node:assert/strict";
import { test } from "node:test";
import { addProfiles } from "../src/profiles.ts";

const kid = { name: "Kids", networks: ["10.0.2.0/24"], lists: ["https://example.org/a.txt"], filtering: true };

test("a missing profile is added with its networks", () => {
  const { config, added, conflicts } = addProfiles({ networkGroupMap: {}, groups: [], enableBlocking: true }, [kid]);
  assert.deepEqual(added, ["Kids"]);
  assert.deepEqual(conflicts, []);
  assert.equal(config.networkGroupMap["10.0.2.0/24"], "Kids");
  assert.deepEqual(config.groups[0]?.["adblockListUrls"], kid.lists);
  assert.equal(config["enableBlocking"], true);
});

test("a profile changed on the page is never overwritten", () => {
  const current = { networkGroupMap: { "10.0.2.9/32": "kids" }, groups: [{ name: "kids", blocked: ["example.com"] }] };
  const { config, added } = addProfiles(current, [kid]);
  assert.deepEqual(added, []);
  assert.deepEqual(config, current);
});

test("a network already assigned keeps its profile and the conflict is reported", () => {
  const current = { networkGroupMap: { "10.0.2.0/24": "Other" }, groups: [{ name: "Other" }] };
  const { config, conflicts } = addProfiles(current, [kid]);
  assert.equal(config.networkGroupMap["10.0.2.0/24"], "Other");
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0] ?? "", /10\.0\.2\.0\/24.*Other.*Kids/);
});
