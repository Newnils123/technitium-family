import { readFileSync } from "node:fs";

export interface Application {
  nom: string;
  domaines: string[];
}

interface Service {
  id: string;
  name: string;
  rules: string[];
}

interface Selection {
  source: string;
  categories: Record<string, string[]>;
}

const DOMAINE = /^\|\|?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^$/;

/** Extrait le domaine d'une règle simple « ||exemple.com^ ». Les règles à motif sont ignorées. */
export function domaineDeRegle(regle: string): string | undefined {
  return DOMAINE.exec(regle)?.[1];
}

export function construireApplications(categories: Selection["categories"], services: Service[]): Application[] {
  const parId = new Map(services.map((s) => [s.id, s]));
  return Object.entries(categories).flatMap(([categorie, ids]) =>
    ids.flatMap((id) => {
      const service = parId.get(id);
      const domaines = [...new Set(service?.rules.map(domaineDeRegle).filter((d) => d !== undefined))].sort();
      return service && domaines.length > 0 ? [{ nom: `${categorie} - ${service.name}`, domaines }] : [];
    }),
  );
}

/** Télécharge le catalogue public et garde les applications choisies. */
export async function chargerApplications(chemin: string): Promise<Application[]> {
  const { source, categories } = JSON.parse(readFileSync(chemin, "utf8")) as Selection;
  const reponse = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!reponse.ok) throw new Error(`catalogue d'applications indisponible (${reponse.status})`);
  const { blocked_services } = (await reponse.json()) as { blocked_services: Service[] };
  return construireApplications(categories, blocked_services);
}
