import { randomUUID } from "node:crypto";
import { analyserHoraire, objet, texte, textes, type Objet } from "./configuration.ts";
import { normaliserDomaine, normaliserReseau } from "./domaines.ts";
import { ErreurSaisie } from "./erreurs.ts";
import type { Etat } from "./etat.ts";
import { listesConnues, RESEAUX_PAR_DEFAUT, sitesManuels, urlDeListe } from "./filtrage.ts";
import { CHAMP, type Liste, type Modele } from "./listes.ts";
import { nouveauGroupe, type ConfigurationBlocage, type GroupeBlocage } from "./profils.ts";

/** Copie de travail : chaque fonction la modifie sur place, le moteur l'enregistre ensuite. */
export interface Travail {
  config: ConfigurationBlocage;
  etat: Etat;
  catalogue: Liste[];
  modeles: Modele[];
}

const NOM = /^[\p{L}\p{N}][\p{L}\p{N} .,'’()&+-]{0,49}$/u;

export function creerProfil(t: Travail, brut: unknown): void {
  const o = objet(brut, "profil");
  const nom = nomLibre(o["nom"], t.config.groups.map((g) => g.name));
  if (o["copie"] !== undefined) {
    const original = trouverGroupe(t, texte(o["copie"], "profil à copier"));
    t.config.groups.push({ ...structuredClone(original), name: nom, blocked: sitesManuels(original, t.etat) });
    t.etat.blocages[nom] = [...(t.etat.blocages[original.name] ?? [])];
    return;
  }
  t.config.groups.push(nouveauGroupe({ nom, listes: [], filtrage: true }));
  if (o["modele"] !== undefined) appliquerModele(t, nom, o);
}

/** Autorise un site dans plusieurs profils d'un coup. Il quitte leurs sites bloqués à la main. */
export function autoriserSite(t: Travail, brut: unknown): void {
  const o = objet(brut, "site");
  const domaine = normaliserDomaine(texte(o["domaine"], "site"));
  const noms = textes(o["profils"], "profils");
  if (noms.length === 0) throw new ErreurSaisie("choisir au moins un profil");
  for (const g of noms.map((nom) => trouverGroupe(t, nom))) {
    const manuels = new Set(sitesManuels(g, t.etat));
    g.blocked = (g.blocked ?? []).filter((d) => d !== domaine || !manuels.has(d));
    g.allowed = [...new Set([...(g.allowed ?? []), domaine])];
  }
}

/** Remplace les listes et les applications du profil. Appareils, horaires et sites ne changent pas. */
export function appliquerModele(t: Travail, nom: string, brut: unknown): void {
  const cle = texte(objet(brut, "demande")["modele"], "modèle");
  const modele = t.modeles.find((x) => x.cle === cle);
  if (!modele) throw new ErreurSaisie("ce modèle n'existe pas", 404);
  changerListes(t, trouverGroupe(t, nom), modele.listes);
  t.etat.blocages[nom] = t.etat.applications.filter((a) => modele.categories.includes(a.categorie)).map((a) => a.id);
}

export function modifierProfil(t: Travail, ancien: string, brut: unknown): void {
  const g = trouverGroupe(t, ancien);
  const o = objet(brut, "profil");
  const autres = t.config.groups.filter((x) => x !== g).map((x) => x.name);
  const nom = o["nom"] === ancien ? ancien : nomLibre(o["nom"], autres);

  changerReseaux(t, ancien, o["reseaux"]);
  changerListes(t, g, textes(o["listes"], "listes"));
  g.enableBlocking = o["filtrage"] === true;
  g.allowed = domaines(o["autorises"]);
  // Un site ajouté à la main n'appartient plus aux applications : il restera bloqué après elles.
  const bloques = domaines(o["bloques"]);
  const places = (t.etat.appliques[ancien] ?? []).filter((d) => !bloques.includes(d));
  g.blocked = [...bloques, ...places];
  t.etat.appliques[ancien] = places;
  t.etat.blocages[ancien] = applicationsConnues(t, o["applications"]);
  if (nom !== ancien) renommer(t, g, nom);
}

export function supprimerProfil(t: Travail, nom: string): void {
  const g = trouverGroupe(t, nom);
  const carte = t.config.networkGroupMap;
  if (RESEAUX_PAR_DEFAUT.some((r) => carte[r] === nom)) {
    throw new ErreurSaisie(`« ${nom} » reçoit les appareils inconnus : donner d'abord ce rôle à un autre profil`);
  }
  for (const r of Object.keys(carte)) if (carte[r] === nom) delete carte[r];
  nettoyerNotes(t);
  t.config.groups.splice(t.config.groups.indexOf(g), 1);
  delete t.etat.blocages[nom];
  delete t.etat.appliques[nom];
  for (const h of t.etat.horaires) h.profils = h.profils.filter((p) => p !== nom);
  // Un horaire sans profil ne peut plus rien bloquer.
  t.etat.horaires = t.etat.horaires.filter((h) => h.profils.length > 0);
}

/** Donne à un profil les appareils inconnus, donc les réseaux 0.0.0.0/0 et [::]/0. */
export function choisirProfilParDefaut(t: Travail, nom: string): void {
  trouverGroupe(t, nom);
  for (const r of RESEAUX_PAR_DEFAUT) t.config.networkGroupMap[r] = nom;
}

export function creerApplication(t: Travail, brut: unknown): void {
  const a = { id: randomUUID(), nom: "", categorie: "Mes groupes", catalogue: [], ajouts: [] };
  t.etat.applications.push(a);
  modifierApplication(t, a.id, brut);
}

export function modifierApplication(t: Travail, id: string, brut: unknown): void {
  const a = t.etat.applications.find((x) => x.id === id);
  if (!a) throw new ErreurSaisie("ce groupe n'existe plus", 404);
  const o = objet(brut, "groupe");
  if (a.catalogue.length === 0) {
    a.nom = nomLibre(o["nom"], t.etat.applications.filter((x) => x !== a).map((x) => x.nom));
  }
  a.ajouts = domaines(o["ajouts"]).filter((d) => !a.catalogue.includes(d));
  if (a.catalogue.length + a.ajouts.length === 0) throw new ErreurSaisie("ajouter au moins un site au groupe");
  const profils = new Set(textes(o["profils"], "profils"));
  for (const { name } of t.config.groups) {
    const reste = (t.etat.blocages[name] ?? []).filter((x) => x !== id);
    t.etat.blocages[name] = profils.has(name) ? [...reste, id] : reste;
  }
}

export function supprimerApplication(t: Travail, id: string): void {
  const a = t.etat.applications.find((x) => x.id === id);
  if (!a) throw new ErreurSaisie("ce groupe n'existe plus", 404);
  if (a.catalogue.length > 0) throw new ErreurSaisie("une application du catalogue ne se supprime pas");
  const horaire = t.etat.horaires.find((h) => h.applications.length === 1 && h.applications[0] === id);
  if (horaire) throw new ErreurSaisie(`l'horaire « ${horaire.nom} » ne bloque que ce groupe : le supprimer d'abord`);
  t.etat.applications = t.etat.applications.filter((x) => x !== a);
  for (const h of t.etat.horaires) h.applications = h.applications.filter((x) => x !== id);
  for (const [profil, ids] of Object.entries(t.etat.blocages)) t.etat.blocages[profil] = ids.filter((x) => x !== id);
}

/** Crée l'horaire, ou remplace celui qui porte cet identifiant. */
export function enregistrerHoraire(t: Travail, brut: unknown, id?: string): void {
  const h = analyserHoraire(brut, new Set(t.config.groups.map((g) => g.name)));
  if (h.profils.length === 0) throw new ErreurSaisie("choisir au moins un profil");
  if (h.applications.length === 0) throw new ErreurSaisie("choisir au moins une application");
  h.applications = applicationsConnues(t, h.applications);
  const autres = t.etat.horaires.filter((x) => x.id !== id);
  if (autres.some((x) => x.nom.toLowerCase() === h.nom.toLowerCase())) throw new ErreurSaisie(`« ${h.nom} » existe déjà`);
  if (id === undefined) {
    t.etat.horaires.push({ id: randomUUID(), ...h });
    return;
  }
  const rang = t.etat.horaires.findIndex((x) => x.id === id);
  if (rang < 0) throw new ErreurSaisie("cet horaire n'existe plus", 404);
  t.etat.horaires[rang] = { id, ...h };
}

export function supprimerHoraire(t: Travail, id: string): void {
  t.etat.horaires = t.etat.horaires.filter((h) => h.id !== id);
}

export function ajouterListe(t: Travail, brut: unknown): void {
  const o = objet(brut, "liste");
  const connues = listesConnues(t.config, t.etat, t.catalogue);
  const nom = nomLibre(o["nom"], connues.map((l) => l.nom));
  const url = URL.parse(texte(o["url"], "adresse de la liste"));
  if (url?.protocol !== "https:" || url.username || url.password) throw new ErreurSaisie("l'adresse de la liste doit commencer par https://");
  if (connues.some((l) => l.url === url.href && l.nom !== nom)) throw new ErreurSaisie("cette liste est déjà au catalogue");
  t.etat.listes.push({ nom, url: url.href, format: o["format"] === "domaines" ? "domaines" : "adblock" });
}

export function supprimerListe(t: Travail, brut: unknown): void {
  const url = texte(objet(brut, "liste")["url"], "adresse de la liste");
  if (!t.etat.listes.some((l) => l.url === url)) throw new ErreurSaisie("seule une liste ajoutée à la main se supprime");
  t.etat.listes = t.etat.listes.filter((l) => l.url !== url);
  for (const g of t.config.groups) changerListes(t, g, urls(g).filter((u) => u !== url));
}

function changerReseaux(t: Travail, profil: string, brut: unknown): void {
  if (!Array.isArray(brut)) throw new ErreurSaisie("réseaux : liste attendue");
  const carte = t.config.networkGroupMap;
  // Technitium accepte plusieurs écritures d'une même adresse, comme 10.0.0.5 et 10.0.0.5/32.
  const ecritures = new Map(Object.keys(carte).map((r) => [normaliserReseau(r), r]));
  const voulus = new Map<string, string>();
  for (const r of brut as unknown[]) {
    const o: Objet = objet(r, "réseau");
    const normale = normaliserReseau(texte(o["adresse"], "adresse"));
    const adresse = ecritures.get(normale) ?? normale;
    const proprietaire = carte[adresse];
    if (proprietaire !== undefined && proprietaire !== profil) throw new ErreurSaisie(`${adresse} appartient déjà au profil « ${proprietaire} »`);
    voulus.set(adresse, typeof o["note"] === "string" ? o["note"].trim().slice(0, 60) : "");
  }
  for (const r of Object.keys(carte)) {
    if (carte[r] !== profil || voulus.has(r)) continue;
    if (RESEAUX_PAR_DEFAUT.includes(r)) throw new ErreurSaisie("les appareils inconnus doivent garder un profil");
    delete carte[r];
  }
  for (const [adresse, note] of voulus) {
    carte[adresse] = profil;
    if (note) t.etat.notes[adresse] = note;
    else delete t.etat.notes[adresse];
  }
  nettoyerNotes(t);
}

function nettoyerNotes(t: Travail): void {
  for (const r of Object.keys(t.etat.notes)) if (!(r in t.config.networkGroupMap)) delete t.etat.notes[r];
}

/** Les réglages propres à une liste déjà présente (objet plutôt qu'adresse) sont gardés. */
function changerListes(t: Travail, g: GroupeBlocage, voulues: string[]): void {
  const connues = new Map(listesConnues(t.config, t.etat, t.catalogue).map((l) => [l.url, l]));
  const presentes = new Set(urls(g));
  for (const champ of Object.values(CHAMP)) {
    g[champ] = ((g[champ] as unknown[] | undefined) ?? []).filter((e) => voulues.includes(urlDeListe(e)));
  }
  for (const url of new Set(voulues)) {
    if (presentes.has(url)) continue;
    const liste = connues.get(url);
    if (!liste) throw new ErreurSaisie("liste inconnue : l'ajouter d'abord au catalogue");
    (g[CHAMP[liste.format]] as unknown[]).push(url);
  }
}

function urls(g: GroupeBlocage): string[] {
  return Object.values(CHAMP).flatMap((c) => ((g[c] as unknown[] | undefined) ?? []).map(urlDeListe));
}

function renommer(t: Travail, g: GroupeBlocage, nom: string): void {
  const ancien = g.name;
  g.name = nom;
  for (const carte of [t.config.networkGroupMap, t.config["localEndPointGroupMap"] as Record<string, string> | undefined]) {
    for (const cle of Object.keys(carte ?? {})) if (carte?.[cle] === ancien) carte[cle] = nom;
  }
  for (const table of [t.etat.blocages, t.etat.appliques]) {
    const valeur = table[ancien];
    delete table[ancien];
    if (valeur) table[nom] = valeur;
  }
  for (const h of t.etat.horaires) h.profils = h.profils.map((p) => (p === ancien ? nom : p));
}

function trouverGroupe(t: Travail, nom: string): GroupeBlocage {
  const g = t.config.groups.find((x) => x.name === nom);
  if (!g) throw new ErreurSaisie(`le profil « ${nom} » n'existe plus`, 404);
  return g;
}

function applicationsConnues(t: Travail, brut: unknown): string[] {
  const connues = new Set(t.etat.applications.map((a) => a.id));
  return [...new Set(textes(brut, "applications"))].filter((id) => connues.has(id));
}

function domaines(brut: unknown): string[] {
  return [...new Set(textes(brut, "sites").map(normaliserDomaine))];
}

function nomLibre(brut: unknown, pris: string[]): string {
  const nom = texte(brut, "nom");
  if (!NOM.test(nom)) throw new ErreurSaisie("nom : 50 caractères au plus, lettres, chiffres et ponctuation simple");
  if (pris.some((p) => p.toLowerCase() === nom.toLowerCase())) throw new ErreurSaisie(`« ${nom} » existe déjà`);
  return nom;
}
