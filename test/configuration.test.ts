import assert from "node:assert/strict";
import { test } from "node:test";
import { analyserConfiguration, estReseau, lireConfiguration } from "../src/configuration.ts";

const listes = { pub: "https://exemple.org/pub.txt" };

test("l'exemple fourni est valide et ne bloque rien par horaire", () => {
  const c = lireConfiguration(new URL("../configuration/profils.exemple.json", import.meta.url).pathname);
  assert.equal(c.profils.length, 4);
  assert.ok(c.horaires.every((h) => !h.actif));
});

test("les réseaux suivent la notation de Technitium", () => {
  for (const r of ["10.0.0.0/24", "0.0.0.0/0", "[::]/0", "[fd00::]/8"]) assert.ok(estReseau(r), r);
  for (const r of ["10.0.0.0", "10.0.0.0/33", "::/0", "[10.0.0.0]/8", "300.0.0.0/8"]) assert.ok(!estReseau(r), r);
});

test("les erreurs de configuration sont refusées", () => {
  const cas: [unknown, RegExp][] = [
    [{ listes, profils: [{ nom: "A", listes: ["absente"] }] }, /absente/],
    [{ listes: { pub: "http://exemple.org" }, profils: [{ nom: "A", listes: ["pub"] }] }, /https/],
    [{ profils: [{ nom: "A" }, { nom: "A" }] }, /même nom/],
    [{ profils: [{ nom: "A", reseaux: ["10.0.0.0/24"] }, { nom: "B", reseaux: ["10.0.0.0/24"] }] }, /deux profils/],
    [{ profils: [{ nom: "A" }], horaires: [{ nom: "H", profils: ["B"], applications: [], debut: "21:00", fin: "07:00" }] }, /inconnu/],
    [{ profils: [{ nom: "A" }], horaires: [{ nom: "H", profils: ["A"], applications: [], debut: "25:00", fin: "07:00" }] }, /heures/],
  ];
  for (const [brut, message] of cas) assert.throws(() => analyserConfiguration(brut), message);
});
