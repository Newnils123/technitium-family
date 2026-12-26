import { listsOfGroup } from "./filtering.ts";
import { newGroup, type BlockingConfig } from "./profiles.ts";

/** Begins the name of the temporary group; the rest is the profile it stands in for. */
const PREFIX = "Live troubleshooting: ";
/** The second one was used up to 0.4 and may be left by a crash just before the update. */
const PREFIXES = [PREFIX, "Dépannage en direct : "];

/**
 * Sends the devices of a profile to a temporary group that only keeps the given lists.
 * The profile itself is untouched and the group name is enough to undo this, even after a crash.
 */
export function lift(config: BlockingConfig, profile: string, keptLists: string[]): BlockingConfig {
  const g = config.groups.find((x) => x.name === profile);
  if (!g || g.enableBlocking === false) return config;
  const name = PREFIX + profile;
  const lists = listsOfGroup(g).map((l) => l.url).filter((url) => keptLists.includes(url));
  return redirect({ ...config, groups: [...config.groups, newGroup({ name, lists, filtering: true })] }, (x) => (x === profile ? name : x));
}

/** The configuration without any temporary group: the one people set up. */
export function restore(config: BlockingConfig): BlockingConfig {
  const prefixOf = (name: string): string | undefined => PREFIXES.find((p) => name.startsWith(p));
  const groups = config.groups.filter((g) => !prefixOf(g.name));
  if (groups.length === config.groups.length) return config;
  return redirect({ ...config, groups }, (x) => x.slice(prefixOf(x)?.length ?? 0));
}

function redirect(config: BlockingConfig, rename: (profile: string) => string): BlockingConfig {
  const map = (m: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(m).map(([n, p]) => [n, rename(p)]));
  const local = config["localEndPointGroupMap"] as Record<string, string> | undefined;
  return { ...config, networkGroupMap: map(config.networkGroupMap), ...(local ? { localEndPointGroupMap: map(local) } : {}) };
}
