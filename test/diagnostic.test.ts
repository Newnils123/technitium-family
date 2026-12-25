import assert from "node:assert/strict";
import { test } from "node:test";
import { juger } from "../src/diagnostic.ts";
import { etatVide } from "../src/etat.ts";
import { chercher, indexer, parents } from "../src/index-listes.ts";
import * as m from "../src/modifications.ts";
import { nouveauGroupe } from "../src/profils.ts";
import { profilDe } from "../src/reseaux.ts";

const PUB = { nom: "Pub", url: "https://exemple.org/pub.txt", format: "adblock" as const, categorie: "Publicité" };
const JOUR = new Date("2026-12-21T12:00:00");
const NUIT = new Date("2026-12-21T23:00:00");

function profil(changements: object = {}) {
  return { ...nouveauGroupe({ nom: "Lou", listes: [PUB.url], filtrage: true }), ...changements };
}

function expliquer(domaine: string, g = profil(), etat = etatVide(), quand = JOUR) {
  const index = indexer("! titre\n||pub.com^\n@@||bon.pub.com^\n", "adblock");
  return juger(domaine, g, etat, new Map([[PUB.url, PUB]]), new Map([[PUB.url, index]]), quand);
}

test("lit les deux formats de listes comme Technitium", () => {
  const adblock = indexer("[Adblock]\r\n||a.com^\r\n||b.com\n||c.com^$third-party\n||d.com^$all\n||e.com/pub^\n@@||f.com^", "adblock");
  const trouve = (d: string) => chercher(adblock.bloques, [d]) !== undefined;
  assert.deepEqual(["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"].map(trouve), [true, true, false, true, false, false]);
  assert.equal(chercher(adblock.autorises, ["f.com"]), "f.com");
  const hotes = indexer("# titre\n0.0.0.0 a.com # note\nb.com\n*.c.com\n127.0.0.1 localhost", "domaines").bloques;
  assert.deepEqual(["a.com", "b.com", "c.com", "localhost"].map((d) => chercher(hotes, [d])), ["a.com", "b.com", "c.com", undefined]);
});

test("un parent bloqué bloque ses sous-domaines, pas ses voisins", () => {
  assert.deepEqual(parents("a.b.com"), ["a.b.com", "b.com", "com"]);
  assert.deepEqual(expliquer("x.y.pub.com").raisons, [{ sorte: "liste", nom: "Pub", categorie: "Publicité", domaine: "pub.com" }]);
  assert.equal(expliquer("mapub.com").etat, "libre");
});

test("une autorisation passe avant tout, une exception de liste aussi", () => {
  assert.equal(expliquer("pub.com", profil({ allowed: ["pub.com"], blocked: ["pub.com"] })).etat, "autorise");
  assert.equal(expliquer("bon.pub.com").etat, "autorise");
  assert.equal(expliquer("pub.com", profil({ enableBlocking: false })).etat, "sans-filtrage");
});

test("distingue site, application et horaire", () => {
  const app = { id: "v", nom: "Vidéo", categorie: "Vidéo", catalogue: ["video.com"], ajouts: [] };
  const h = { id: "h", nom: "Nuit", actif: true, profils: ["Lou"], applications: ["v"], jours: [], debut: "21:00", fin: "07:00" };
  const sortes = (etat: object, quand: Date, g = profil()) => expliquer("cdn.video.com", g, { ...etatVide(), applications: [app], ...etat }, quand).raisons.map((r) => r.sorte);
  assert.deepEqual(sortes({ blocages: { Lou: ["v"] } }, JOUR), ["application"]);
  assert.deepEqual(sortes({ horaires: [h] }, NUIT), ["horaire"]);
  assert.deepEqual(sortes({ horaires: [h] }, JOUR), []);
  const places = profil({ blocked: ["video.com"] });
  assert.deepEqual(sortes({ blocages: { Lou: ["v"] }, appliques: { Lou: ["video.com"] } }, JOUR, places), ["application"]);
  assert.deepEqual(sortes({}, JOUR, places), ["site"]);
});

test("une liste injoignable est signalée", () => {
  const v = juger("pub.com", profil(), etatVide(), new Map([[PUB.url, PUB]]), new Map(), JOUR);
  assert.deepEqual([v.etat, v.illisibles], ["libre", ["Pub"]]);
});

test("la plage la plus précise donne le profil", () => {
  const carte = { "0.0.0.0/0": "Inconnus", "[::]/0": "Inconnus", "10.0.1.0/24": "Lou", "10.0.1.7/32": "Télé" };
  assert.deepEqual(["10.0.1.5", "10.0.1.7", "10.0.2.1", "::ffff:10.0.1.5", "fd00::1", "faux"].map((a) => profilDe(a, carte)), ["Lou", "Télé", "Inconnus", "Lou", "Inconnus", undefined]);
});

test("autoriser un site le retire des sites bloqués à la main, dans chaque profil choisi", () => {
  const groups = ["Lou", "Max", "Zoé"].map((nom) => ({ ...profil({ blocked: ["pub.com", "autre.com"] }), name: nom }));
  const t: m.Travail = { config: { networkGroupMap: {}, groups }, etat: etatVide(), catalogue: [], modeles: [] };
  m.autoriserSite(t, { domaine: "https://pub.com/page", profils: ["Lou", "Max"] });
  m.autoriserSite(t, { domaine: "pub.com", profils: ["Lou"] });
  assert.deepEqual(t.config.groups.map((g) => [g.allowed, g.blocked]), [[["pub.com"], ["autre.com"]], [["pub.com"], ["autre.com"]], [[], ["pub.com", "autre.com"]]]);
  assert.throws(() => m.autoriserSite(t, { domaine: "pub.com", profils: ["Absent"] }), /n'existe plus/);
});
