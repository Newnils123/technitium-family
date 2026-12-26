import type { Profile } from "./configuration.ts";
import type { Technitium } from "./technitium.ts";

const APP = "Advanced Blocking";

export interface BlockingGroup {
  name: string;
  enableBlocking?: boolean;
  allowed?: string[];
  blocked?: string[];
  [key: string]: unknown;
}

/** Configuration of Technitium's "Advanced Blocking" app. */
export interface BlockingConfig {
  networkGroupMap: Record<string, string>;
  groups: BlockingGroup[];
  [key: string]: unknown;
}

export async function readBlocking(dns: Technitium): Promise<BlockingConfig> {
  const { config } = await dns.call<{ config: string | null }>("apps/config/get", { name: APP });
  if (!config) throw new Error(`the "${APP}" app is not installed in Technitium`);
  return JSON.parse(config) as BlockingConfig;
}

export async function writeBlocking(dns: Technitium, config: BlockingConfig): Promise<void> {
  await dns.call("apps/config/set", { name: APP, config: JSON.stringify(config, null, 2) });
}

/**
 * Adds missing profiles and networks. What already exists is never changed:
 * the settings made on the page prevail.
 */
export function addProfiles(current: BlockingConfig, profiles: Profile[]): { config: BlockingConfig; added: string[]; conflicts: string[] } {
  const present = new Set(current.groups.map((g) => g.name.toLowerCase()));
  const missing = profiles.filter((p) => !present.has(p.name.toLowerCase()));
  const map = { ...current.networkGroupMap };
  const conflicts: string[] = [];
  for (const p of missing) {
    for (const n of p.networks) {
      if (n in map) conflicts.push(`${n} stays with profile "${map[n]}" instead of "${p.name}"`);
      else map[n] = p.name;
    }
  }
  return {
    config: { ...current, networkGroupMap: map, groups: [...current.groups, ...missing.map(newGroup)] },
    added: missing.map((p) => p.name),
    conflicts,
  };
}

export function newGroup(p: Pick<Profile, "name" | "lists" | "filtering">): BlockingGroup {
  return {
    name: p.name,
    enableBlocking: p.filtering,
    allowTxtBlockingReport: true,
    blockAsNxDomain: true,
    blockingAddresses: ["0.0.0.0", "::"],
    allowed: [],
    blocked: [],
    allowListUrls: [],
    blockListUrls: [],
    allowedRegex: [],
    blockedRegex: [],
    regexAllowListUrls: [],
    regexBlockListUrls: [],
    adblockListUrls: p.lists,
  };
}
