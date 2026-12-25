import assert from "node:assert/strict";
import { test } from "node:test";
import { construireApplications, domaineDeRegle, fusionnerCatalogue } from "../src/applications.ts";

test("seules les règles de domaine simples sont reprises", () => {
  assert.equal(domaineDeRegle("||tiktok.com^"), "tiktok.com");
  assert.equal(domaineDeRegle("|www.tiktok.com^"), "www.tiktok.com");
  assert.equal(domaineDeRegle("||playstation.com"), "playstation.com");
  for (const r of ["||ads*.exemple.com^", "/motif/", "||exemple.com^$dnstype=~CNAME", "||exemple"]) assert.equal(domaineDeRegle(r), undefined, r);
});

test("les applications sont classées, sans doublon ni groupe vide", () => {
  const services = [
    { id: "a", name: "Appli", rules: ["||b.com^", "||a.com^", "||b.com^"] },
    { id: "vide", name: "Vide", rules: ["/motif/"] },
  ];
  assert.deepEqual(construireApplications({ Jeux: ["a", "vide", "inconnu"] }, services), [{ id: "a", nom: "Appli", categorie: "Jeux", catalogue: ["a.com", "b.com"], ajouts: [] }]);
});

test("une mise à jour du catalogue garde les ajouts et refuse une perte soudaine", () => {
  const app = (id: string, catalogue: string[], ajouts: string[] = []) => ({ id, nom: id, categorie: "Jeux", catalogue, ajouts });
  const actuelles = [app("a", ["1.com", "2.com"], ["moi.com"]), app("b", ["1.com", "2.com", "3.com"]), app("mien", [], ["x.com"])];
  const recues = [app("a", ["1.com", "9.com"]), app("b", ["1.com"]), app("neuve", ["n.com"])];
  assert.deepEqual(fusionnerCatalogue(actuelles, recues), [app("a", ["1.com", "9.com"], ["moi.com"]), actuelles[1], actuelles[2], app("neuve", ["n.com"])]);
});
