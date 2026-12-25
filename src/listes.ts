import { readFileSync } from "node:fs";

export interface Liste {
  /** Repère court, pour les listes du catalogue livré. */
  cle?: string;
  nom: string;
  categorie?: string;
  description?: string;
  url: string;
  /** adblock : « ||exemple.com^ » ; domaines : un site par ligne ou fichier hosts. */
  format: "adblock" | "domaines";
}

/** Champ de la configuration de Technitium pour chaque format. */
export const CHAMP = { adblock: "adblockListUrls", domaines: "blockListUrls" } as const;

export function chargerListes(chemin: string): Liste[] {
  return JSON.parse(readFileSync(chemin, "utf8")) as Liste[];
}

/** Point de départ d'un profil : des listes et des catégories d'applications, sans rien de personnel. */
export interface Modele {
  cle: string;
  nom: string;
  description: string;
  listes: string[];
  /** Catégories d'applications bloquées en entier. */
  categories: string[];
}

/** Remplace les repères de listes par leurs adresses. Un repère inconnu est une erreur du catalogue. */
export function chargerModeles(chemin: string, listes: Liste[]): Modele[] {
  const adresses = new Map(listes.map((l) => [l.cle, l.url]));
  return (JSON.parse(readFileSync(chemin, "utf8")) as Modele[]).map((m) => ({
    ...m,
    listes: m.listes.map((cle) => {
      const url = adresses.get(cle);
      if (!url) throw new Error(`modèle « ${m.nom} » : liste inconnue « ${cle} »`);
      return url;
    }),
  }));
}

/** Nom lisible d'une liste présente dans Technitium mais absente du catalogue. */
export function nomParDefaut(url: string): string {
  const { hostname, pathname } = new URL(url);
  const morceaux = pathname.split("/").filter(Boolean);
  // Sur GitHub, l'auteur est au début du chemin et non dans le nom du site.
  const auteur = hostname === "raw.githubusercontent.com" ? morceaux.shift() : hostname;
  const fichier = morceaux.slice(-2).join("/").replace(/\.txt$/, "");
  return fichier ? `${auteur}, ${fichier}` : hostname;
}
