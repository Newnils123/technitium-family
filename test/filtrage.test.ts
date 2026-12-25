import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { etatVide } from "../src/etat.ts";
import { construireVue, memeBlocage, reconcilier } from "../src/filtrage.ts";
import { chargerListes, chargerModeles } from "../src/listes.ts";
import * as m from "../src/modifications.ts";
import { nouveauGroupe } from "../src/profils.ts";

const NUIT = new Date("2026-12-21T23:00:00");
const JOUR = new Date("2026-12-21T12:00:00");
const LISTE = { nom: "Pub", url: "https://exemple.org/pub.txt", format: "adblock" as const };
const MODELE = { cle: "jeux", nom: "Sans jeux", description: "", listes: [LISTE.url], categories: ["Jeux"] };

function depart(): m.Travail {
  const config = {
    networkGroupMap: { "10.0.1.0/24": "Lou", "0.0.0.0/0": "Inconnus" },
    localEndPointGroupMap: {},
    groups: ["Lou", "Inconnus"].map((nom) => nouveauGroupe({ nom, listes: [], filtrage: true })),
  };
  const app = (id: string, catalogue: string[]) => ({ id, nom: id, categorie: "Jeux", catalogue, ajouts: [] });
  return { config, etat: { ...etatVide(), applications: [app("a", ["a.com", "commun.com"]), app("b", ["b.com", "commun.com"])] }, catalogue: [LISTE], modeles: [MODELE] };
}

const bloques = (t: m.Travail, nom = "Lou") => t.config.groups.find((g) => g.name === nom)?.blocked;
const passer = (t: m.Travail, instant: Date): void => void Object.assign(t, reconcilier(t.config, t.etat, instant));
const profil = (t: m.Travail, changements: object, nom = "Lou") => {
  const p = construireVue(t.config, t.etat, t.catalogue, []).profils.find((x) => x.nom === nom);
  m.modifierProfil(t, nom, { ...p, ...changements });
};
const horaire = { nom: "Nuit", actif: true, profils: ["Lou"], applications: ["b"], jours: [], debut: "21:00", fin: "07:00" };

test("un horaire ajoute puis retire ses sites sans toucher au reste", () => {
  const t = depart();
  profil(t, { applications: ["a"], bloques: ["main.com"] });
  m.enregistrerHoraire(t, horaire);
  passer(t, NUIT);
  assert.deepEqual(bloques(t), ["main.com", "a.com", "b.com", "commun.com"]);
  assert.deepEqual(bloques(t, "Inconnus"), []);
  passer(t, JOUR);
  assert.deepEqual(bloques(t), ["main.com", "a.com", "commun.com"]);
});

test("un site ajouté à la main reste bloqué quand l'application ne l'est plus", () => {
  const t = depart();
  profil(t, { applications: ["a"] });
  passer(t, JOUR);
  profil(t, { bloques: ["a.com"] });
  profil(t, { applications: [] });
  passer(t, JOUR);
  assert.deepEqual(bloques(t), ["a.com"]);
});

test("l'empreinte ne change pas quand seule l'heure change", () => {
  const t = depart();
  m.enregistrerHoraire(t, horaire);
  passer(t, JOUR);
  const avant = construireVue(t.config, t.etat, [], []).version;
  const jour = t.config;
  passer(t, NUIT);
  assert.equal(construireVue(t.config, t.etat, [], []).version, avant);
  assert.ok(!memeBlocage(jour, t.config));
});

test("renommer un profil emporte réseaux, applications et horaires", () => {
  const t = depart();
  m.enregistrerHoraire(t, horaire);
  profil(t, { nom: "Camille", applications: ["a"] });
  passer(t, NUIT);
  assert.equal(t.config.networkGroupMap["10.0.1.0/24"], "Camille");
  assert.deepEqual(t.etat.horaires[0]?.profils, ["Camille"]);
  assert.deepEqual(bloques(t, "Camille"), ["a.com", "b.com", "commun.com"]);
});

test("les réseaux sont remis en forme, nommés et jamais partagés", () => {
  const t = depart();
  profil(t, { reseaux: [{ adresse: "10.0.1.77/24", note: "Chambre" }, { adresse: "10.0.9.5" }] });
  assert.equal(t.config.networkGroupMap["10.0.1.0/24"], "Lou");
  assert.equal(t.config.networkGroupMap["10.0.9.5/32"], "Lou");
  assert.deepEqual(t.etat.notes, { "10.0.1.0/24": "Chambre" });
  assert.throws(() => profil(t, { reseaux: [{ adresse: "10.0.9.5" }, { adresse: "0.0.0.0/0" }] }, "Inconnus"), /Lou/);
  assert.throws(() => profil(t, { reseaux: [] }, "Inconnus"), /inconnus/);
});

test("une adresse déjà connue sous une autre écriture n'est pas attribuée deux fois", () => {
  const t = depart();
  t.config.networkGroupMap["10.0.9.5"] = "Lou";
  assert.throws(() => profil(t, { reseaux: [{ adresse: "0.0.0.0/0" }, { adresse: "10.0.9.5/32" }] }, "Inconnus"), /Lou/);
  profil(t, { reseaux: [{ adresse: "10.0.9.5/32", note: "Tablette" }] });
  assert.deepEqual(t.config.networkGroupMap, { "0.0.0.0/0": "Inconnus", "10.0.9.5": "Lou" });
});

test("un profil supprimé libère ses réseaux, sauf celui des appareils inconnus", () => {
  const t = depart();
  m.enregistrerHoraire(t, horaire);
  assert.throws(() => m.supprimerProfil(t, "Inconnus"), /inconnus/);
  m.supprimerProfil(t, "Lou");
  assert.deepEqual(t.config.networkGroupMap, { "0.0.0.0/0": "Inconnus" });
  assert.deepEqual(t.etat.horaires, []);
});

test("seules les listes connues s'activent, et leurs réglages propres sont gardés", () => {
  const t = depart();
  const reglee = { url: "https://exemple.org/hosts", blockAsNxDomain: false };
  Object.assign(t.config.groups[0] ?? {}, { blockListUrls: [reglee] });
  profil(t, { listes: [reglee.url, LISTE.url] });
  assert.deepEqual(t.config.groups[0]?.["blockListUrls"], [reglee]);
  assert.deepEqual(t.config.groups[0]?.["adblockListUrls"], [LISTE.url]);
  assert.throws(() => profil(t, { listes: ["https://ailleurs.org/x"] }), /inconnue/);
  assert.throws(() => m.ajouterListe(t, { nom: "X", url: "http://exemple.org" }), /https/);
});

test("un groupe créé à la main accepte des adresses collées et se supprime proprement", () => {
  const t = depart();
  m.creerApplication(t, { nom: "Devoirs", ajouts: ["https://www.Exemple.com/page?x=1", "*.autre.org"], profils: ["Lou"] });
  const id = t.etat.applications.at(-1)?.id ?? "";
  assert.deepEqual(t.etat.applications.at(-1)?.ajouts, ["www.exemple.com", "autre.org"]);
  m.supprimerApplication(t, id);
  assert.deepEqual(t.etat.blocages["Lou"], []);
  assert.throws(() => m.supprimerApplication(t, "a"), /catalogue/);
});

test("un modèle remplace listes et applications, sans toucher aux appareils, sites et horaires", () => {
  const t = depart();
  m.enregistrerHoraire(t, horaire);
  profil(t, { bloques: ["main.com"], autorises: ["utile.com"] });
  m.appliquerModele(t, "Lou", { modele: "jeux" });
  const p = construireVue(t.config, t.etat, t.catalogue, []).profils[0];
  assert.deepEqual([p?.listes, p?.applications], [[LISTE.url], ["a", "b"]]);
  assert.deepEqual([p?.bloques, p?.autorises, p?.reseaux.length, t.etat.horaires.length], [["main.com"], ["utile.com"], 1, 1]);
  m.creerProfil(t, { nom: "Neuf", modele: "jeux" });
  m.creerProfil(t, { nom: "Copie", copie: "Neuf" });
  assert.deepEqual(t.etat.blocages["Copie"], ["a", "b"]);
  assert.throws(() => m.appliquerModele(t, "Lou", { modele: "absent" }), /modèle/);
});

test("les catalogues livrés sont cohérents", () => {
  const dossier = new URL("../configuration/", import.meta.url).pathname;
  const listes = chargerListes(`${dossier}listes.json`);
  const { categories } = JSON.parse(readFileSync(`${dossier}applications.json`, "utf8")) as { categories: object };
  for (const x of chargerModeles(`${dossier}modeles.json`, listes)) for (const c of x.categories) assert.ok(c in categories, c);
  assert.equal(new Set(listes.map((l) => l.url)).size, listes.length);
});
