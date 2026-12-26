import { createHash } from "node:crypto";
import { domainsOf, type Application } from "./applications.ts";
import { defaultName, FIELD, type List, type Template } from "./lists.ts";
import type { BlockingConfig, BlockingGroup } from "./profiles.ts";
import { isRunning } from "./schedules.ts";
import type { SavedSchedule, State } from "./state.ts";

export interface ProfileView {
  name: string;
  filtering: boolean;
  safeSearch: boolean;
  /** Receives the devices that have no profile of their own. */
  isDefault: boolean;
  networks: { address: string; note: string }[];
  lists: string[];
  allowed: string[];
  blocked: string[];
  applications: string[];
}

export interface View {
  version: string;
  profiles: ProfileView[];
  applications: Application[];
  schedules: SavedSchedule[];
  lists: (List & { custom: boolean })[];
  templates: Template[];
}

export const DEFAULT_NETWORKS = ["0.0.0.0/0", "[::]/0"];

/** Applications that a schedule blocks right now for a profile. */
export function blockedBySchedule(state: State, profile: string, now: Date): string[] {
  const running = state.schedules.filter((s) => s.profiles.includes(profile) && isRunning(s, now));
  return [...new Set(running.flatMap((s) => s.applications))];
}

/**
 * Works out the domains Technitium must block now. Sites added by hand are recognised
 * by comparison with `applied` and are never removed.
 */
export function reconcile(config: BlockingConfig, state: State, now: Date): { config: BlockingConfig; state: State } {
  const domains = new Map(state.applications.map((a) => [a.id, domainsOf(a)]));
  const applied: Record<string, string[]> = {};
  const groups = config.groups.map((g) => {
    const manual = manualSites(g, state);
    const present = new Set(manual);
    const blocked = [...(state.blocked[g.name] ?? []), ...blockedBySchedule(state, g.name, now)];
    const wanted = blocked.flatMap((id) => domains.get(id) ?? []);
    const added = [...new Set(wanted)].filter((d) => !present.has(d)).sort();
    if (added.length > 0) applied[g.name] = added;
    return { ...g, blocked: [...manual, ...added] };
  });
  return { config: { ...config, groups }, state: { ...state, applied } };
}

export function manualSites(g: BlockingGroup, state: State): string[] {
  const placed = new Set(state.applied[g.name]);
  return (g.blocked ?? []).filter((d) => !placed.has(d));
}

/** Same blocking, whatever the order of the domains? Avoids reloading Technitium for nothing. */
export function sameBlocking(a: BlockingConfig, b: BlockingConfig): boolean {
  const key = (c: BlockingConfig): string => JSON.stringify({ ...c, groups: c.groups.map((g) => ({ ...g, blocked: [...(g.blocked ?? [])].sort() })) });
  return key(a) === key(b);
}

/** A list entry is an address, or an object that contains it. */
export function listUrl(entry: unknown): string {
  return typeof entry === "string" ? entry : String((entry as { url?: unknown }).url);
}

export function listsOfGroup(g: BlockingGroup): List[] {
  return (["adblock", "domains"] as const).flatMap((format) =>
    ((g[FIELD[format]] as unknown[] | undefined) ?? []).map(listUrl).map((url) => ({ name: defaultName(url), url, format })),
  );
}

export function knownLists(config: BlockingConfig, state: State, catalog: List[]): View["lists"] {
  const custom = new Set(state.lists.map((l) => l.url));
  const byUrl = new Map<string, List>();
  for (const l of [...catalog, ...state.lists, ...config.groups.flatMap(listsOfGroup)]) if (!byUrl.has(l.url)) byUrl.set(l.url, l);
  return [...byUrl.values()].map((l) => ({ ...l, custom: custom.has(l.url) }));
}

/** Everything the page can change. The fingerprint is used to refuse a change made on an outdated page. */
export function buildView(config: BlockingConfig, state: State, catalog: List[], templates: Template[]): View {
  const content = {
    profiles: config.groups.map((g): ProfileView => {
      const networks = Object.keys(config.networkGroupMap).filter((n) => config.networkGroupMap[n] === g.name);
      return {
        name: g.name,
        filtering: g.enableBlocking !== false,
        safeSearch: state.safeSearch.includes(g.name),
        isDefault: networks.some((n) => DEFAULT_NETWORKS.includes(n)),
        networks: networks.map((address) => ({ address, note: state.notes[address] ?? "" })),
        lists: listsOfGroup(g).map((l) => l.url),
        allowed: g.allowed ?? [],
        blocked: manualSites(g, state),
        applications: state.blocked[g.name] ?? [],
      };
    }),
    applications: state.applications,
    schedules: state.schedules,
    lists: knownLists(config, state, catalog),
    templates,
  };
  return { version: createHash("sha256").update(JSON.stringify(content)).digest("base64url").slice(0, 16), ...content };
}
