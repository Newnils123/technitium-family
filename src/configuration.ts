import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { ErreurSaisie } from "./erreurs.ts";

export interface Profil {
  nom: string;
  reseaux: string[];
  listes: string[];
  /** false : ce profil laisse tout passer. */
  filtrage: boolean;
}

export interface Horaire {
  nom: string;
  actif: boolean;
  profils: string[];
  applications: string[];
  /** Jour où la plage commence. 0 = dimanche … 6 = samedi ; vide = tous les jours. */
  jours: number[];
  debut: string;
  /** Antérieure ou égale au début : le lendemain. */
  fin: string;
}

export interface Configuration {
  profils: Profil[];
  horaires: Horaire[];
}

export type Objet = Record<string, unknown>;

const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Lit et vérifie le fichier de profils. Toute erreur nomme l'élément fautif. */
export function lireConfiguration(chemin: string): Configuration {
  return analyserConfiguration(JSON.parse(readFileSync(chemin, "utf8")));
}

export function analyserConfiguration(brut: unknown): Configuration {
  const racine = objet(brut, "configuration");
  const catalogue = objet(racine["listes"] ?? {}, "listes");
  const profils = tableau(racine["profils"], "profils").map((p) => analyserProfil(p, catalogue));
  const noms = new Set(profils.map((p) => p.nom));
  if (noms.size !== profils.length) throw new ErreurSaisie("deux profils portent le même nom");

  const reseaux = profils.flatMap((p) => p.reseaux);
  const double = reseaux.find((r, i) => reseaux.indexOf(r) !== i);
  if (double) throw new ErreurSaisie(`le réseau ${double} est attribué à deux profils`);

  const horaires = tableau(racine["horaires"] ?? [], "horaires").map((h) => analyserHoraire(h, noms));
  return { profils, horaires };
}

function analyserProfil(brut: unknown, catalogue: Objet): Profil {
  const o = objet(brut, "profil");
  const nom = texte(o["nom"], "nom du profil");
  const reseaux = textes(o["reseaux"] ?? [], `réseaux de « ${nom} »`);
  for (const r of reseaux) if (!estReseau(r)) throw new ErreurSaisie(`« ${nom} » : réseau invalide ${r}`);
  const listes = textes(o["listes"] ?? [], `listes de « ${nom} »`).map((cle) => {
    const url = catalogue[cle];
    if (typeof url !== "string" || !url.startsWith("https://")) {
      throw new ErreurSaisie(`« ${nom} » : la liste « ${cle} » n'est pas définie avec une adresse https`);
    }
    return url;
  });
  return { nom, reseaux, listes, filtrage: o["filtrage"] !== false };
}

export function analyserHoraire(brut: unknown, connus: Set<string>): Horaire {
  const o = objet(brut, "horaire");
  const nom = texte(o["nom"], "nom de l'horaire");
  const profils = textes(o["profils"], `profils de « ${nom} »`);
  const inconnu = profils.find((p) => !connus.has(p));
  if (inconnu) throw new ErreurSaisie(`« ${nom} » : profil inconnu « ${inconnu} »`);
  const jours = tableau(o["jours"] ?? [], `jours de « ${nom} »`).map((j) => {
    if (!Number.isInteger(j) || Number(j) < 0 || Number(j) > 6) throw new ErreurSaisie(`« ${nom} » : jour invalide ${String(j)}`);
    return Number(j);
  });
  const debut = texte(o["debut"], `début de « ${nom} »`);
  const fin = texte(o["fin"], `fin de « ${nom} »`);
  if (!HEURE.test(debut) || !HEURE.test(fin)) throw new ErreurSaisie(`« ${nom} » : heures invalides`);
  // Inactif par défaut : rien ne se bloque sans un geste volontaire.
  return { nom, actif: o["actif"] === true, profils, applications: textes(o["applications"], `applications de « ${nom} »`), jours, debut, fin };
}

/** Accepte la notation de Technitium : 10.0.0.0/24 ou [fd00::]/8. */
export function estReseau(valeur: string): boolean {
  const m = /^(?:\[([^\]]+)\]|([^/[\]]+))\/(\d{1,3})$/.exec(valeur);
  if (!m) return false;
  const [adresse, version] = m[1] ? [m[1], 6] : [m[2] ?? "", 4];
  return isIP(adresse) === version && Number(m[3]) <= (version === 6 ? 128 : 32);
}

export function objet(v: unknown, quoi: string): Objet {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ErreurSaisie(`${quoi} : objet attendu`);
  return v as Objet;
}

function tableau(v: unknown, quoi: string): unknown[] {
  if (!Array.isArray(v)) throw new ErreurSaisie(`${quoi} : liste attendue`);
  return v;
}

export function texte(v: unknown, quoi: string): string {
  if (typeof v !== "string" || v.trim() === "") throw new ErreurSaisie(`${quoi} : texte attendu`);
  return v.trim();
}

export function textes(v: unknown, quoi: string): string[] {
  return tableau(v, quoi).map((x) => texte(x, quoi));
}
