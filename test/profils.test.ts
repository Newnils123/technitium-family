import assert from "node:assert/strict";
import { test } from "node:test";
import { ajouterProfils } from "../src/profils.ts";

const enfant = { nom: "Enfants", reseaux: ["10.0.2.0/24"], listes: ["https://exemple.org/a.txt"], filtrage: true };

test("un profil absent est ajouté avec ses réseaux", () => {
  const { configuration, ajoutes, conflits } = ajouterProfils({ networkGroupMap: {}, groups: [], enableBlocking: true }, [enfant]);
  assert.deepEqual(ajoutes, ["Enfants"]);
  assert.deepEqual(conflits, []);
  assert.equal(configuration.networkGroupMap["10.0.2.0/24"], "Enfants");
  assert.deepEqual(configuration.groups[0]?.["adblockListUrls"], enfant.listes);
  assert.equal(configuration["enableBlocking"], true);
});

test("un profil modifié à la souris n'est jamais écrasé", () => {
  const actuelle = { networkGroupMap: { "10.0.2.9/32": "enfants" }, groups: [{ name: "enfants", blocked: ["exemple.com"] }] };
  const { configuration, ajoutes } = ajouterProfils(actuelle, [enfant]);
  assert.deepEqual(ajoutes, []);
  assert.deepEqual(configuration, actuelle);
});

test("un réseau déjà attribué garde son profil et le conflit est signalé", () => {
  const actuelle = { networkGroupMap: { "10.0.2.0/24": "Autre" }, groups: [{ name: "Autre" }] };
  const { configuration, conflits } = ajouterProfils(actuelle, [enfant]);
  assert.equal(configuration.networkGroupMap["10.0.2.0/24"], "Autre");
  assert.equal(conflits.length, 1);
  assert.match(conflits[0] ?? "", /10\.0\.2\.0\/24.*Autre.*Enfants/);
});
