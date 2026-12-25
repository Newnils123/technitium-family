import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Application } from "./applications.ts";
import type { Horaire } from "./configuration.ts";
import type { Liste } from "./listes.ts";

export interface HoraireEnregistre extends Horaire {
  id: string;
}

/** Ce que Technitium ne sait pas retenir. Profils, réseaux, listes et sites restent chez lui. */
export interface Etat {
  version: 1;
  applications: Application[];
  /** Applications bloquées en permanence, par profil. */
  blocages: Record<string, string[]>;
  horaires: HoraireEnregistre[];
  /** Listes ajoutées à la main au catalogue. */
  listes: Liste[];
  /** Nom donné à chaque réseau ou appareil. */
  notes: Record<string, string>;
  /** Domaines placés dans Technitium par ce programme, à distinguer de ceux ajoutés à la main. */
  appliques: Record<string, string[]>;
  horairesImportes?: boolean;
}

export function etatVide(): Etat {
  return { version: 1, applications: [], blocages: {}, horaires: [], listes: [], notes: {}, appliques: {} };
}

export function lireEtat(chemin: string): Etat {
  if (!existsSync(chemin)) return etatVide();
  const etat = JSON.parse(readFileSync(chemin, "utf8")) as Etat;
  if (etat.version !== 1) throw new Error(`${chemin} : version ${String(etat.version)} inconnue`);
  return { ...etatVide(), ...etat };
}

/** Écrit à côté puis renomme : une coupure de courant ne laisse jamais un fichier à moitié écrit. */
export function ecrireEtat(chemin: string, etat: Etat): void {
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(`${chemin}.nouveau`, JSON.stringify(etat, null, 1), { mode: 0o600, flush: true });
  renameSync(`${chemin}.nouveau`, chemin);
}
