import { createHash } from "node:crypto";
import { domainesDe, type Application } from "./applications.ts";
import type { Etat, HoraireEnregistre } from "./etat.ts";
import { estEnCours } from "./horaires.ts";
import { CHAMP, nomParDefaut, type Liste, type Modele } from "./listes.ts";
import type { ConfigurationBlocage, GroupeBlocage } from "./profils.ts";

export interface VueProfil {
  nom: string;
  filtrage: boolean;
  /** Reçoit les appareils qui n'ont pas de profil à eux. */
  parDefaut: boolean;
  reseaux: { adresse: string; note: string }[];
  listes: string[];
  autorises: string[];
  bloques: string[];
  applications: string[];
}

export interface Vue {
  version: string;
  profils: VueProfil[];
  applications: Application[];
  horaires: HoraireEnregistre[];
  listes: (Liste & { personnelle: boolean })[];
  modeles: Modele[];
}

export const RESEAUX_PAR_DEFAUT = ["0.0.0.0/0", "[::]/0"];

/** Applications qu'un horaire bloque à cet instant pour un profil. */
export function bloqueesParHoraire(etat: Etat, profil: string, maintenant: Date): string[] {
  const enCours = etat.horaires.filter((h) => h.profils.includes(profil) && estEnCours(h, maintenant));
  return [...new Set(enCours.flatMap((h) => h.applications))];
}

/**
 * Calcule les domaines que Technitium doit bloquer maintenant. Les sites ajoutés à la main sont
 * reconnus par différence avec `appliques` et ne sont jamais retirés.
 */
export function reconcilier(config: ConfigurationBlocage, etat: Etat, maintenant: Date): { config: ConfigurationBlocage; etat: Etat } {
  const domaines = new Map(etat.applications.map((a) => [a.id, domainesDe(a)]));
  const appliques: Record<string, string[]> = {};
  const groups = config.groups.map((g) => {
    const manuels = sitesManuels(g, etat);
    const dejaLa = new Set(manuels);
    const bloquees = [...(etat.blocages[g.name] ?? []), ...bloqueesParHoraire(etat, g.name, maintenant)];
    const voulus = bloquees.flatMap((id) => domaines.get(id) ?? []);
    const ajoutes = [...new Set(voulus)].filter((d) => !dejaLa.has(d)).sort();
    if (ajoutes.length > 0) appliques[g.name] = ajoutes;
    return { ...g, blocked: [...manuels, ...ajoutes] };
  });
  return { config: { ...config, groups }, etat: { ...etat, appliques } };
}

export function sitesManuels(g: GroupeBlocage, etat: Etat): string[] {
  const places = new Set(etat.appliques[g.name]);
  return (g.blocked ?? []).filter((d) => !places.has(d));
}

/** Le même blocage, à l'ordre des domaines près ? Évite de recharger Technitium pour rien. */
export function memeBlocage(a: ConfigurationBlocage, b: ConfigurationBlocage): boolean {
  const cle = (c: ConfigurationBlocage): string =>
    JSON.stringify({ ...c, groups: c.groups.map((g) => ({ ...g, blocked: [...(g.blocked ?? [])].sort() })) });
  return cle(a) === cle(b);
}

/** Une entrée de liste est une adresse, ou un objet qui la contient. */
export function urlDeListe(entree: unknown): string {
  return typeof entree === "string" ? entree : String((entree as { url?: unknown }).url);
}

export function listesDuGroupe(g: GroupeBlocage): Liste[] {
  return (["adblock", "domaines"] as const).flatMap((format) =>
    ((g[CHAMP[format]] as unknown[] | undefined) ?? []).map(urlDeListe).map((url) => ({ nom: nomParDefaut(url), url, format })),
  );
}

export function listesConnues(config: ConfigurationBlocage, etat: Etat, catalogue: Liste[]): Vue["listes"] {
  const personnelles = new Set(etat.listes.map((l) => l.url));
  const parUrl = new Map<string, Liste>();
  for (const l of [...catalogue, ...etat.listes, ...config.groups.flatMap(listesDuGroupe)]) if (!parUrl.has(l.url)) parUrl.set(l.url, l);
  return [...parUrl.values()].map((l) => ({ ...l, personnelle: personnelles.has(l.url) }));
}

/** Tout ce que la page peut modifier. L'empreinte sert à refuser une modification faite sur une page périmée. */
export function construireVue(config: ConfigurationBlocage, etat: Etat, catalogue: Liste[], modeles: Modele[]): Vue {
  const contenu = {
    profils: config.groups.map((g): VueProfil => {
      const reseaux = Object.keys(config.networkGroupMap).filter((r) => config.networkGroupMap[r] === g.name);
      return {
        nom: g.name,
        filtrage: g.enableBlocking !== false,
        parDefaut: reseaux.some((r) => RESEAUX_PAR_DEFAUT.includes(r)),
        reseaux: reseaux.map((adresse) => ({ adresse, note: etat.notes[adresse] ?? "" })),
        listes: listesDuGroupe(g).map((l) => l.url),
        autorises: g.allowed ?? [],
        bloques: sitesManuels(g, etat),
        applications: etat.blocages[g.name] ?? [],
      };
    }),
    applications: etat.applications,
    horaires: etat.horaires,
    listes: listesConnues(config, etat, catalogue),
    modeles,
  };
  return { version: createHash("sha256").update(JSON.stringify(contenu)).digest("base64url").slice(0, 16), ...contenu };
}
