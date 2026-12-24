import assert from "node:assert/strict";
import { test } from "node:test";
import { versCompanion } from "../src/preparation.ts";
import { environnementCompanion } from "../src/superviseur.ts";

const reglages = { urlTechnitium: "http://dns:5380", nom: "DNS", donnees: "/data", cheminJeton: "/data/jeton-horaires" };

test("le Companion ne stocke jamais les requêtes", () => {
  for (const jeton of [true, false]) assert.equal(environnementCompanion(reglages, jeton)["QUERY_LOG_SQLITE_ENABLED"], "false");
});

test("le jeton des horaires n'est transmis que par fichier", () => {
  assert.equal(environnementCompanion(reglages, true)["TECHNITIUM_SCHEDULE_TOKEN_FILE"], "/data/jeton-horaires");
  assert.ok(!("TECHNITIUM_SCHEDULE_TOKEN_FILE" in environnementCompanion(reglages, false)));
});

test("un horaire bloque sans surveiller ni prévenir par e-mail", () => {
  const h = { nom: "Nuit", actif: true, profils: ["Enfants"], applications: ["Jeux - X"], jours: [1], debut: "21:00", fin: "07:00" };
  const envoi = versCompanion(h, "Europe/Zurich");
  assert.equal(envoi["action"], "block");
  assert.deepEqual(envoi["notifyEmails"], []);
  assert.equal(envoi["timezone"], "Europe/Zurich");
});
