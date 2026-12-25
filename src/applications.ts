import { readFileSync } from "node:fs";

/** Une application du catalogue public, ou un groupe de sites créé à la main. */
export interface Application {
  id: string;
  nom: string;
  categorie: string;
  /** Domaines du catalogue, tenus à jour. Vide pour un groupe créé à la main. */
  catalogue: string[];
  /** Domaines ajoutés à la main, jamais touchés par les mises à jour. */
  ajouts: string[];
}

interface Service {
  id: string;
  name: string;
  rules: string[];
}

interface Selection {
  source: string;
  categories: Record<string, string[]>;
  /** Applications absentes du catalogue public. */
  complements: { id: string; nom: string; categorie: string; domaines: string[] }[];
}

const DOMAINE = /^\|\|?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^?$/;

export function domainesDe(a: Application): string[] {
  return [...new Set([...a.catalogue, ...a.ajouts])];
}

/** Extrait le domaine d'une règle simple « ||exemple.com^ », dont le « ^ » final est parfois omis. Les règles à motif sont ignorées. */
export function domaineDeRegle(regle: string): string | undefined {
  return DOMAINE.exec(regle)?.[1];
}

export function construireApplications(categories: Selection["categories"], services: Service[]): Application[] {
  const parId = new Map(services.map((s) => [s.id, s]));
  return Object.entries(categories).flatMap(([categorie, ids]) =>
    ids.flatMap((id) => {
      const service = parId.get(id);
      const catalogue = [...new Set(service?.rules.map(domaineDeRegle).filter((d) => d !== undefined))].sort();
      return service && catalogue.length > 0 ? [{ id, nom: service.name, categorie, catalogue, ajouts: [] }] : [];
    }),
  );
}

/**
 * Met à jour les domaines du catalogue en gardant les ajouts et les groupes faits à la main.
 * Une application qui perd plus de la moitié de ses domaines d'un coup est laissée telle quelle.
 */
export function fusionnerCatalogue(actuelles: Application[], recues: Application[]): Application[] {
  const parId = new Map(recues.map((a) => [a.id, a]));
  const connues = new Set(actuelles.map((a) => a.id));
  return [
    ...actuelles.map((a) => {
      const recue = parId.get(a.id);
      return recue && recue.catalogue.length * 2 >= a.catalogue.length ? { ...recue, ajouts: a.ajouts } : a;
    }),
    ...recues.filter((a) => !connues.has(a.id)),
  ];
}

/** Télécharge le catalogue public et garde les applications choisies. */
export async function chargerApplications(chemin: string): Promise<Application[]> {
  const { source, categories, complements } = JSON.parse(readFileSync(chemin, "utf8")) as Selection;
  const reponse = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!reponse.ok) throw new Error(`catalogue d'applications indisponible (${reponse.status})`);
  const { blocked_services } = (await reponse.json()) as { blocked_services: Service[] };
  return [
    ...construireApplications(categories, blocked_services),
    ...complements.map(({ domaines, ...a }) => ({ ...a, catalogue: domaines, ajouts: [] })),
  ];
}
