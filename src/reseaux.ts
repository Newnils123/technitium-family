import { BlockList, isIP } from "node:net";

/** Profil d'un appareil selon Technitium : la plage la plus précise l'emporte. */
export function profilDe(adresse: string, carte: Record<string, string>): string | undefined {
  const nue = adresse.replace(/^::ffff:(?=\d+\.)/i, "");
  const version = isIP(nue);
  if (version === 0) return undefined;
  let meilleur: { profil: string; prefixe: number } | undefined;
  for (const [reseau, profil] of Object.entries(carte)) {
    const [base = "", longueur = version === 6 ? "128" : "32"] = reseau.replace(/[[\]]/g, "").split("/");
    const prefixe = Number(longueur);
    if (isIP(base) !== version || (meilleur && meilleur.prefixe >= prefixe)) continue;
    const plage = new BlockList();
    const type = version === 6 ? "ipv6" : "ipv4";
    plage.addSubnet(base, prefixe, type);
    if (plage.check(nue, type)) meilleur = { profil, prefixe };
  }
  return meilleur?.profil;
}
