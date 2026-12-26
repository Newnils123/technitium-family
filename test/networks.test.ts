import assert from "node:assert/strict";
import { test } from "node:test";
import { profileOf, rangesOf } from "../src/networks.ts";

const MAP = { "0.0.0.0/0": "Unknown", "[::]/0": "Unknown", "10.0.1.0/24": "Lou", "10.0.1.7": "TV", "10.0.1.64/26": "Max", "[fd00:1::]/64": "Lou" };

test("a profile without exceptions keeps its ranges", () => {
  assert.deepEqual(rangesOf(["TV", "Max"], MAP), ["10.0.1.64/26", "10.0.1.7/32"]);
  assert.deepEqual(rangesOf([], MAP), []);
});

test("the ranges cover exactly the devices of the chosen profiles", () => {
  const addresses = ["10.0.1.0", "10.0.1.6", "10.0.1.7", "10.0.1.8", "10.0.1.63", "10.0.1.64", "10.0.1.127", "10.0.1.128", "10.0.1.255", "10.0.0.255", "10.0.2.0", "8.8.8.8", "255.255.255.255", "::1", "fd00:1::1", "fd00:1:0:1::", "ffff::"];
  for (const chosen of [["Lou"], ["Unknown"], ["Lou", "TV"], ["Unknown", "Max"], ["Unknown", "Lou", "TV", "Max"]]) {
    const cover = Object.fromEntries(rangesOf(chosen, MAP).map((r) => [r.includes(":") ? `[${r.replace("/", "]/")}` : r, "yes"]));
    for (const a of addresses) assert.equal(profileOf(a, cover) === "yes", chosen.includes(profileOf(a, MAP) ?? ""), `${chosen.join("+")} ${a}`);
  }
});
