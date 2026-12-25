import { domainesDe } from "./applications.ts";
import type { Etat } from "./etat.ts";
import { bloqueesParHoraire, listesConnues, listesDuGroupe, sitesManuels } from "./filtrage.ts";
import { chercher, IndexListes, parents, type IndexListe } from "./index-listes.ts";
import type { Liste } from "./listes.ts";
import type { ConfigurationBlocage, GroupeBlocage } from "./profils.ts";

export interface Raison {
  sorte: "site" | "application" | "horaire" | "liste";
  /** Nom de l'application, de l'horaire ou de la liste. Vide pour un site ajouté à la main. */
  nom: string;
  categorie?: string;
  /** Domaine qui déclenche la règle : celui demandé, ou un de ses parents. */
  domaine: string;
}

export interface Verdict {
  profil: string;
  etat: "bloque" | "autorise" | "libre" | "sans-filtrage";
  /** Pourquoi le site est bloqué, ou la règle qui l'autorise. */
  raisons: Raison[];
  /** Listes qui n'ont pas pu être lues : le verdict peut être incomplet. */
  illisibles: string[];
}

export interface Contexte {
  config: ConfigurationBlocage;
  etat: Etat;
  catalogue: Liste[];
}

/** Explique le sort d'un domaine, sans interroger Technitium : il ne répond que pour l'appareil qui demande. */
export class Diagnostic {
  readonly #index = new IndexListes();

  async expliquer({ config, etat, catalogue }: Contexte, domaines: string[], profils?: string[]): Promise<Verdict[][]> {
    const groupes = config.groups.filter((g) => !profils || profils.includes(g.name));
    const actifs = groupes.filter((g) => g.enableBlocking !== false);
    const index = await this.#index.lire([...new Map(actifs.flatMap(listesDuGroupe).map((l) => [l.url, l])).values()]);
    const listes = new Map(listesConnues(config, etat, catalogue).map((l) => [l.url, l]));
    const maintenant = new Date();
    return domaines.map((d) => groupes.map((g) => juger(d, g, etat, listes, index, maintenant)));
  }
}

/** Dans l'ordre de Technitium : ce qui est autorisé passe avant tout blocage. */
export function juger(domaine: string, g: GroupeBlocage, etat: Etat, listes: Map<string, Liste>, index: Map<string, IndexListe | undefined>, maintenant: Date): Verdict {
  const verdict = (sort: Verdict["etat"], raisons: Raison[] = [], illisibles: string[] = []): Verdict => ({ profil: g.name, etat: sort, raisons, illisibles });
  if (g.enableBlocking === false) return verdict("sans-filtrage");

  const noms = parents(domaine);
  const parmi = (domaines: string[]): string | undefined => noms.find((n) => domaines.includes(n));
  const autorise = parmi(g.allowed ?? []);
  if (autorise) return verdict("autorise", [{ sorte: "site", nom: "", domaine: autorise }]);

  const siennes = listesDuGroupe(g).map((l) => ({ liste: listes.get(l.url) ?? l, index: index.get(l.url) }));
  const illisibles = siennes.filter((s) => !s.index).map((s) => s.liste.nom);
  const dansListes = (sorte: keyof IndexListe): Raison[] =>
    siennes.flatMap(({ liste, index: i }) => {
      const trouve = i && chercher(i[sorte], noms);
      return trouve ? [{ sorte: "liste", nom: liste.nom, ...(liste.categorie ? { categorie: liste.categorie } : {}), domaine: trouve } as const] : [];
    });
  const exceptions = dansListes("autorises");
  if (exceptions.length > 0) return verdict("autorise", exceptions, illisibles);

  const raisons: Raison[] = [];
  const manuel = parmi(sitesManuels(g, etat));
  if (manuel) raisons.push({ sorte: "site", nom: "", domaine: manuel });
  const applications = etat.applications.flatMap((a) => {
    const trouve = parmi(domainesDe(a));
    return trouve ? [{ id: a.id, nom: a.nom, categorie: a.categorie, domaine: trouve }] : [];
  });
  const permanentes = new Set(etat.blocages[g.name]);
  const parHoraire = new Set(bloqueesParHoraire(etat, g.name, maintenant));
  for (const { id, ...a } of applications) {
    if (permanentes.has(id)) raisons.push({ sorte: "application", ...a });
    else if (parHoraire.has(id)) raisons.push({ sorte: "horaire", ...a });
  }
  raisons.push(...dansListes("bloques"));
  return verdict(raisons.length > 0 ? "bloque" : "libre", raisons, illisibles);
}
