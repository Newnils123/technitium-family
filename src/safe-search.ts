import { readFileSync } from "node:fs";
import { InputError } from "./errors.ts";
import type { Technitium } from "./technitium.ts";

const APP = "Split Horizon";
const RECORD = "SplitHorizon.SimpleCNAME";
/** Named network of the app, used by every record. Only this list changes afterwards. */
const NETWORK = "safesearch";
const AT_ONCE = 8;

interface AppConfig {
  networks?: Record<string, string[]>;
  [key: string]: unknown;
}

/** Search engine address, followed by the names that must lead to it. */
export type Engines = Record<string, string[]>;

export function loadEngines(path: string): Engines {
  return (JSON.parse(readFileSync(path, "utf8")) as { engines: Engines }).engines;
}

/**
 * Installs what SafeSearch needs in Technitium. Can be run again: it only adds what is missing.
 * Each search engine gets a forwarder zone, so that other devices still receive its normal answer.
 */
export async function prepareSafeSearch(dns: Technitium, engines: Engines): Promise<void> {
  if (!(await dns.canModify("Zones"))) throw new InputError("The first use of SafeSearch adds zones to Technitium: sign in with an account that can modify zones.", {}, 403);
  if (!(await isInstalled(dns))) await install(dns);
  const { zones } = await dns.call<{ zones: { name: string; type: string }[] }>("zones/list");
  const types = new Map(zones.map((z) => [z.name.toLowerCase(), z.type]));
  const pending = Object.entries(engines).flatMap(([target, names]) => names.map((name) => ({ name, target })));
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = pending.pop(); next; next = pending.pop()) await prepareZone(dns, next.name, next.target, types.get(next.name));
    }),
  );
}

async function prepareZone(dns: Technitium, zone: string, target: string, type: string | undefined): Promise<void> {
  if (type === undefined) {
    await dns.call("zones/create", { zone, type: "Forwarder", forwarder: "this-server", dnssecValidation: "true" });
  } else {
    // A zone someone made for another purpose is theirs: never changed.
    if (type !== "Forwarder") return console.warn(`SafeSearch: zone ${zone} already exists, left as is.`);
    const { records } = await dns.call<{ records: { type: string }[] }>("zones/records/get", { domain: zone, zone });
    if (records.some((r) => r.type === "APP")) return;
  }
  await dns.call("zones/records/add", { zone, domain: zone, type: "APP", ttl: "300", appName: APP, classPath: RECORD, recordData: JSON.stringify({ [NETWORK]: target }) });
}

/** Tells Technitium which devices get SafeSearch. Writes only if something changes. */
export async function applySafeSearch(dns: Technitium, ranges: string[]): Promise<void> {
  const { config } = await dns.call<{ config: string | null }>("apps/config/get", { name: APP });
  const current = JSON.parse(config ?? "{}") as AppConfig;
  if (JSON.stringify(current.networks?.[NETWORK] ?? []) === JSON.stringify(ranges)) return;
  await dns.call("apps/config/set", { name: APP, config: JSON.stringify({ ...current, networks: { ...current.networks, [NETWORK]: ranges } }, null, 2) });
}

async function isInstalled(dns: Technitium): Promise<boolean> {
  const { apps } = await dns.call<{ apps: { name: string }[] }>("apps/list");
  return apps.some((a) => a.name === APP);
}

async function install(dns: Technitium): Promise<void> {
  const { storeApps } = await dns.call<{ storeApps: { name: string; url: string }[] }>("apps/listStoreApps");
  const url = storeApps.find((a) => a.name === APP)?.url;
  if (!url) throw new InputError("Install the “{app}” app in Technitium first.", { app: APP }, 503);
  await dns.call("apps/downloadAndInstall", { name: APP, url });
}
