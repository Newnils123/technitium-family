import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseConfiguration } from "../src/configuration.ts";
import { restore } from "../src/lift.ts";
import { renameOldFiles } from "../src/migration.ts";
import { readState } from "../src/state.ts";

test("the state written by 0.4 is read entirely", () => {
  const folder = mkdtempSync(join(tmpdir(), "family-"));
  const old = {
    version: 1,
    applications: [{ id: "a", nom: "A", categorie: "Réseaux", catalogue: ["a.com"], ajouts: ["b.com"] }, { id: "g", nom: "Devoirs", categorie: "Mes groupes", catalogue: [], ajouts: ["c.com"] }],
    blocages: { Lou: ["a"] },
    horaires: [{ id: "h", nom: "Nuit", actif: true, profils: ["Lou"], applications: ["a"], jours: [1], debut: "21:00", fin: "07:00" }],
    listes: [{ nom: "X", url: "https://example.org/x", format: "domaines" }],
    notes: { "10.0.1.0/24": "Chambre" },
    appliques: { Lou: ["a.com"] },
    horairesImportes: true,
  };
  writeFileSync(join(folder, "famille.json"), JSON.stringify(old));
  writeFileSync(join(folder, "jeton-horaires"), "x");
  renameOldFiles(folder);
  assert.ok(existsSync(join(folder, "schedules-token")));
  assert.deepEqual(readState(join(folder, "state.json")), {
    version: 2,
    applications: [{ id: "a", name: "A", category: "Social", catalog: ["a.com"], extras: ["b.com"] }, { id: "g", name: "Devoirs", category: "My groups", catalog: [], extras: ["c.com"] }],
    blocked: { Lou: ["a"] },
    schedules: [{ id: "h", name: "Nuit", active: true, profiles: ["Lou"], applications: ["a"], days: [1], start: "21:00", end: "07:00" }],
    lists: [{ name: "X", url: "https://example.org/x", format: "domains" }],
    notes: { "10.0.1.0/24": "Chambre" },
    applied: { Lou: ["a.com"] },
    safeSearch: [],
    schedulesImported: true,
  });
});

test("a profile file with French keys still works", () => {
  const horaire = { nom: "Nuit", profils: ["Lou"], applications: ["Réseaux - TikTok"], debut: "21:00", fin: "07:00" };
  const c = parseConfiguration({ listes: { pub: "https://example.org/a" }, profils: [{ nom: "Lou", reseaux: ["10.0.1.0/24"], listes: ["pub"], filtrage: false }], horaires: [horaire] });
  assert.deepEqual(c.profiles, [{ name: "Lou", networks: ["10.0.1.0/24"], lists: ["https://example.org/a"], filtering: false }]);
  assert.deepEqual([c.schedules[0]?.applications, c.schedules[0]?.active, c.schedules[0]?.days], [["Social - TikTok"], false, []]);
});

test("a lift left by 0.4 is undone", () => {
  const left = { networkGroupMap: { "10.0.1.0/24": "Dépannage en direct : Lou" }, groups: [{ name: "Lou" }, { name: "Dépannage en direct : Lou" }] };
  assert.deepEqual(restore(left), { networkGroupMap: { "10.0.1.0/24": "Lou" }, groups: [{ name: "Lou" }] });
});
