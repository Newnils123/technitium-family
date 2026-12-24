import type { Profil } from "./configuration.ts";

export interface GroupeBlocage {
  name: string;
  [cle: string]: unknown;
}

/** Configuration de l'application « Advanced Blocking » de Technitium. */
export interface ConfigurationBlocage {
  networkGroupMap: Record<string, string>;
  groups: GroupeBlocage[];
  [cle: string]: unknown;
}

/**
 * Ajoute les profils et réseaux absents. Ce qui existe déjà n'est jamais modifié :
 * les réglages faits à la souris font foi.
 */
export function ajouterProfils(
  actuelle: ConfigurationBlocage,
  profils: Profil[],
): { configuration: ConfigurationBlocage; ajoutes: string[]; conflits: string[] } {
  const presents = new Set(actuelle.groups.map((g) => g.name.toLowerCase()));
  const nouveaux = profils.filter((p) => !presents.has(p.nom.toLowerCase()));
  const carte = { ...actuelle.networkGroupMap };
  const conflits: string[] = [];
  for (const p of nouveaux) {
    for (const r of p.reseaux) {
      if (r in carte) conflits.push(`${r} reste au profil « ${carte[r]} » au lieu de « ${p.nom} »`);
      else carte[r] = p.nom;
    }
  }
  return {
    configuration: { ...actuelle, networkGroupMap: carte, groups: [...actuelle.groups, ...nouveaux.map(groupe)] },
    ajoutes: nouveaux.map((p) => p.nom),
    conflits,
  };
}

function groupe(p: Profil): GroupeBlocage {
  return {
    name: p.nom,
    enableBlocking: p.filtrage,
    allowTxtBlockingReport: true,
    blockAsNxDomain: true,
    blockingAddresses: ["0.0.0.0", "::"],
    allowed: [],
    blocked: [],
    allowListUrls: [],
    blockListUrls: [],
    allowedRegex: [],
    blockedRegex: [],
    regexAllowListUrls: [],
    regexBlockListUrls: [],
    adblockListUrls: p.listes,
  };
}
