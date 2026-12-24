import assert from "node:assert/strict";
import { test } from "node:test";
import { construireApplications, domaineDeRegle } from "../src/applications.ts";

test("seules les règles de domaine simples sont reprises", () => {
  assert.equal(domaineDeRegle("||tiktok.com^"), "tiktok.com");
  assert.equal(domaineDeRegle("|www.tiktok.com^"), "www.tiktok.com");
  for (const r of ["||ads*.exemple.com^", "/motif/", "||exemple.com^$dnstype=~CNAME", "||exemple"]) assert.equal(domaineDeRegle(r), undefined, r);
});

test("les applications sont classées, sans doublon ni groupe vide", () => {
  const services = [
    { id: "a", name: "Appli", rules: ["||b.com^", "||a.com^", "||b.com^"] },
    { id: "vide", name: "Vide", rules: ["/motif/"] },
  ];
  assert.deepEqual(construireApplications({ Jeux: ["a", "vide", "inconnu"] }, services), [{ nom: "Jeux - Appli", domaines: ["a.com", "b.com"] }]);
});
