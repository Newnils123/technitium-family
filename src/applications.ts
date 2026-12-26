import { readFileSync } from "node:fs";

/** An application of the public catalog, or a group of sites made by hand. */
export interface Application {
  id: string;
  name: string;
  category: string;
  /** Domains of the catalog, kept up to date. Empty for a group made by hand. */
  catalog: string[];
  /** Domains added by hand, never touched by updates. */
  extras: string[];
}

interface Service {
  id: string;
  name: string;
  rules: string[];
}

interface Selection {
  source: string;
  categories: Record<string, string[]>;
  /** Applications missing from the public catalog. */
  extras: { id: string; name: string; category: string; domains: string[] }[];
}

const DOMAIN = /^\|\|?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\^?$/;

export function domainsOf(a: Application): string[] {
  return [...new Set([...a.catalog, ...a.extras])];
}

/** The domain of a simple rule "||example.com^", whose final "^" is sometimes missing. Pattern rules are ignored. */
export function domainOfRule(rule: string): string | undefined {
  return DOMAIN.exec(rule)?.[1];
}

export function buildApplications(categories: Selection["categories"], services: Service[]): Application[] {
  const byId = new Map(services.map((s) => [s.id, s]));
  return Object.entries(categories).flatMap(([category, ids]) =>
    ids.flatMap((id) => {
      const service = byId.get(id);
      const catalog = [...new Set(service?.rules.map(domainOfRule).filter((d) => d !== undefined))].sort();
      return service && catalog.length > 0 ? [{ id, name: service.name, category, catalog, extras: [] }] : [];
    }),
  );
}

/**
 * Updates the domains of the catalog and keeps additions and groups made by hand.
 * An application that suddenly loses more than half of its domains is left as is.
 */
export function mergeCatalog(current: Application[], received: Application[]): Application[] {
  const byId = new Map(received.map((a) => [a.id, a]));
  const known = new Set(current.map((a) => a.id));
  return [
    ...current.map((a) => {
      const update = byId.get(a.id);
      return update && update.catalog.length * 2 >= a.catalog.length ? { ...update, extras: a.extras } : a;
    }),
    ...received.filter((a) => !known.has(a.id)),
  ];
}

/** Downloads the public catalog and keeps the chosen applications. */
export async function loadApplications(path: string): Promise<Application[]> {
  const { source, categories, extras } = JSON.parse(readFileSync(path, "utf8")) as Selection;
  const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`application catalog unavailable (${response.status})`);
  const { blocked_services } = (await response.json()) as { blocked_services: Service[] };
  return [
    ...buildApplications(categories, blocked_services),
    ...extras.map(({ domains, ...a }) => ({ ...a, catalog: domains, extras: [] })),
  ];
}
