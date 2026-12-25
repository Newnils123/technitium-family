import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { ErreurSaisie } from "./erreurs.ts";

const DOMAINE = /^(?=.{2,253}$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/;

/** Accepte « exemple.com », « *.exemple.com » ou une adresse de page collée, et rend le domaine. */
export function normaliserDomaine(saisie: string): string {
  const hote = saisie
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\*?\./, "")
    .replace(/\.$/, "");
  const domaine = domainToASCII(hote);
  if (!DOMAINE.test(domaine) || isIP(domaine)) throw new ErreurSaisie(`« ${saisie.trim()} » n'est pas un nom de site valide`);
  return domaine;
}

/** Rend la notation de Technitium (10.0.0.0/24 ou [fd00::]/8). Une adresse seule vise un seul appareil. */
export function normaliserReseau(saisie: string): string {
  const m = /^\[?([0-9a-f:.]+)\]?(?:\/(\d{1,3}))?$/i.exec(saisie.trim());
  const adresse = m?.[1]?.toLowerCase() ?? "";
  const version = isIP(adresse);
  const longueur = version === 6 ? 128 : 32;
  const prefixe = Number(m?.[2] ?? longueur);
  if (version === 0 || prefixe > longueur) throw new ErreurSaisie(`« ${saisie.trim()} » n'est pas une adresse ou une plage valide`);
  return version === 6 ? `[${adresse}]/${prefixe}` : `${debutDePlage(adresse, prefixe)}/${prefixe}`;
}

function debutDePlage(adresse: string, prefixe: number): string {
  const valeur = adresse.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);
  const taille = 2 ** (32 - prefixe);
  const debut = Math.floor(valeur / taille) * taille;
  return [24, 16, 8, 0].map((d) => Math.floor(debut / 2 ** d) % 256).join(".");
}
