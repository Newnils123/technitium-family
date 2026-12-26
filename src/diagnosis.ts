import { domainsOf } from "./applications.ts";
import { blockedBySchedule, knownLists, listsOfGroup, manualSites } from "./filtering.ts";
import { ListIndexes, parents, search, type ListIndex } from "./list-index.ts";
import type { List } from "./lists.ts";
import type { BlockingConfig, BlockingGroup } from "./profiles.ts";
import type { State } from "./state.ts";

export interface Reason {
  kind: "site" | "application" | "schedule" | "list";
  /** Name of the application or list. Empty for a site added by hand. */
  name: string;
  category?: string;
  /** Domain that triggers the rule: the requested one, or one of its parents. */
  domain: string;
}

export interface Verdict {
  profile: string;
  outcome: "blocked" | "allowed" | "free" | "unfiltered";
  /** Why the site is blocked, or the rule that allows it. */
  reasons: Reason[];
  /** DNS alias of the site that triggered the rule, when it is not the site itself. */
  alias?: string;
  /** Lists that could not be read: the verdict may be incomplete. */
  unreadable: string[];
}

export interface Context {
  config: BlockingConfig;
  state: State;
  catalog: List[];
}

/** Explains what happens to a domain, without asking Technitium: it only answers for the device that asks. */
export class Diagnosis {
  readonly #indexes = new ListIndexes();

  async explain({ config, state, catalog }: Context, domains: string[], profiles?: string[]): Promise<Verdict[][]> {
    const groups = config.groups.filter((g) => !profiles || profiles.includes(g.name));
    const active = groups.filter((g) => g.enableBlocking !== false);
    const indexes = await this.#indexes.read([...new Map(active.flatMap(listsOfGroup).map((l) => [l.url, l])).values()]);
    const lists = new Map(knownLists(config, state, catalog).map((l) => [l.url, l]));
    const now = new Date();
    return domains.map((d) => groups.map((g) => judge(d, g, state, lists, indexes, now)));
  }

  /** Each chain is a name followed by its aliases. As in Technitium, the first name with a rule decides. */
  async explainChains(context: Context, chains: string[][], profile: string): Promise<Verdict[]> {
    const names = [...new Set(chains.flat())];
    const verdicts = new Map((await this.explain(context, names, [profile])).map((v, i) => [names[i], v[0]]));
    return chains.map((chain) => {
      const rank = chain.findIndex((name) => !["free", undefined].includes(verdicts.get(name)?.outcome));
      const name = chain[Math.max(rank, 0)];
      const v = verdicts.get(name) ?? { profile, outcome: "free", reasons: [], unreadable: [] };
      return rank > 0 && name ? { ...v, alias: name } : v;
    });
  }
}

/** In Technitium's order: what is allowed comes before any block. */
export function judge(domain: string, g: BlockingGroup, state: State, lists: Map<string, List>, indexes: Map<string, ListIndex | undefined>, now: Date): Verdict {
  const verdict = (outcome: Verdict["outcome"], reasons: Reason[] = [], unreadable: string[] = []): Verdict => ({ profile: g.name, outcome, reasons, unreadable });
  if (g.enableBlocking === false) return verdict("unfiltered");

  const names = parents(domain);
  const among = (domains: string[]): string | undefined => names.find((n) => domains.includes(n));
  const allowed = among(g.allowed ?? []);
  if (allowed) return verdict("allowed", [{ kind: "site", name: "", domain: allowed }]);

  const own = listsOfGroup(g).map((l) => ({ list: lists.get(l.url) ?? l, index: indexes.get(l.url) }));
  const unreadable = own.filter((o) => !o.index).map((o) => o.list.name);
  const inLists = (side: keyof ListIndex): Reason[] =>
    own.flatMap(({ list, index }) => {
      const found = index && search(index[side], names);
      return found ? [{ kind: "list", name: list.name, ...(list.category ? { category: list.category } : {}), domain: found } as const] : [];
    });
  const exceptions = inLists("allowed");
  if (exceptions.length > 0) return verdict("allowed", exceptions, unreadable);

  const reasons: Reason[] = [];
  const manual = among(manualSites(g, state));
  if (manual) reasons.push({ kind: "site", name: "", domain: manual });
  const applications = state.applications.flatMap((a) => {
    const found = among(domainsOf(a));
    return found ? [{ id: a.id, name: a.name, category: a.category, domain: found }] : [];
  });
  const permanent = new Set(state.blocked[g.name]);
  const scheduled = new Set(blockedBySchedule(state, g.name, now));
  for (const { id, ...a } of applications) {
    if (permanent.has(id)) reasons.push({ kind: "application", ...a });
    else if (scheduled.has(id)) reasons.push({ kind: "schedule", ...a });
  }
  reasons.push(...inLists("blocked"));
  return verdict(reasons.length > 0 ? "blocked" : "free", reasons, unreadable);
}
