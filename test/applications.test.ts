import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApplications, domainOfRule, mergeCatalog } from "../src/applications.ts";

test("only simple domain rules are taken", () => {
  assert.equal(domainOfRule("||tiktok.com^"), "tiktok.com");
  assert.equal(domainOfRule("|www.tiktok.com^"), "www.tiktok.com");
  assert.equal(domainOfRule("||playstation.com"), "playstation.com");
  for (const r of ["||ads*.example.com^", "/pattern/", "||example.com^$dnstype=~CNAME", "||example"]) assert.equal(domainOfRule(r), undefined, r);
});

test("applications are sorted, without duplicates or empty groups", () => {
  const services = [
    { id: "a", name: "App", rules: ["||b.com^", "||a.com^", "||b.com^"] },
    { id: "empty", name: "Empty", rules: ["/pattern/"] },
  ];
  assert.deepEqual(buildApplications({ Games: ["a", "empty", "unknown"] }, services), [{ id: "a", name: "App", category: "Games", catalog: ["a.com", "b.com"], extras: [] }]);
});

test("a catalog update keeps additions and refuses a sudden loss", () => {
  const app = (id: string, catalog: string[], extras: string[] = []) => ({ id, name: id, category: "Games", catalog, extras });
  const current = [app("a", ["1.com", "2.com"], ["me.com"]), app("b", ["1.com", "2.com", "3.com"]), app("mine", [], ["x.com"])];
  const received = [app("a", ["1.com", "9.com"]), app("b", ["1.com"]), app("new", ["n.com"])];
  assert.deepEqual(mergeCatalog(current, received), [app("a", ["1.com", "9.com"], ["me.com"]), current[1], current[2], app("new", ["n.com"])]);
});
