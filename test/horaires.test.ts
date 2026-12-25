import assert from "node:assert/strict";
import { test } from "node:test";
import { estEnCours } from "../src/horaires.ts";

// Le 21 décembre 2026 est un lundi.
const le = (jour: number, heure: string) => new Date(`2026-12-${20 + jour}T${heure}:00`);
const plage = (jours: number[], debut: string, fin: string) => ({ nom: "H", actif: true, profils: [], applications: [], jours, debut, fin });

test("une plage de nuit commencée le lundi dure jusqu'au mardi matin", () => {
  const h = plage([1], "22:30", "07:00");
  for (const [j, heure, attendu] of [[1, "22:29", false], [1, "22:30", true], [2, "00:00", true], [2, "06:59", true], [2, "07:00", false], [2, "23:00", false], [1, "03:00", false]] as const) {
    assert.equal(estEnCours(h, le(j, heure)), attendu, `${j} ${heure}`);
  }
});

test("le samedi soir passe au dimanche, et le dimanche soir au lundi", () => {
  assert.ok(estEnCours(plage([6], "23:00", "08:00"), le(7, "01:00")));
  assert.ok(estEnCours(plage([0], "22:30", "08:00"), le(1, "07:00")));
});

test("une plage de journée, une journée entière et un horaire en pause", () => {
  assert.ok(estEnCours(plage([], "12:00", "14:00"), le(3, "13:59")));
  assert.ok(!estEnCours(plage([], "12:00", "14:00"), le(3, "14:00")));
  assert.ok(estEnCours(plage([3], "00:00", "00:00"), le(3, "23:59")));
  assert.ok(!estEnCours(plage([3], "00:00", "00:00"), le(4, "00:00")));
  assert.ok(!estEnCours({ ...plage([], "00:00", "00:00"), actif: false }, le(3, "12:00")));
});
