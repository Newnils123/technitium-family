import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { InputError } from "./errors.ts";
import { migrateProfiles } from "./migration.ts";

export interface Profile {
  name: string;
  networks: string[];
  lists: string[];
  /** false: this profile lets everything through. */
  filtering: boolean;
}

export interface Schedule {
  name: string;
  active: boolean;
  profiles: string[];
  applications: string[];
  /** Day on which the time slot starts. 0 = Sunday … 6 = Saturday; empty = every day. */
  days: number[];
  start: string;
  /** Earlier than or equal to the start: the next day. */
  end: string;
}

export interface Configuration {
  profiles: Profile[];
  schedules: Schedule[];
}

export type Dictionary = Record<string, unknown>;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Reads and checks the profile file. Every error names the faulty item. */
export function readConfiguration(path: string): Configuration {
  return parseConfiguration(JSON.parse(readFileSync(path, "utf8")));
}

export function parseConfiguration(raw: unknown): Configuration {
  let root = dictionary(raw, "configuration");
  if ("profils" in root) root = migrateProfiles(root);
  const catalog = dictionary(root["lists"] ?? {}, "lists");
  const profiles = array(root["profiles"], "profiles").map((p) => parseProfile(p, catalog));
  const names = new Set(profiles.map((p) => p.name));
  if (names.size !== profiles.length) throw new InputError("two profiles have the same name");

  const networks = profiles.flatMap((p) => p.networks);
  const twice = networks.find((n, i) => networks.indexOf(n) !== i);
  if (twice) throw new InputError("network {network} belongs to two profiles", { network: twice });

  const schedules = array(root["schedules"] ?? [], "schedules").map((s) => parseSchedule(s, names));
  return { profiles, schedules };
}

function parseProfile(raw: unknown, catalog: Dictionary): Profile {
  const o = dictionary(raw, "profile");
  const name = text(o["name"], "profile name");
  const networks = texts(o["networks"] ?? [], "networks");
  for (const network of networks) if (!isNetwork(network)) throw new InputError("“{name}”: invalid network {network}", { name, network });
  const lists = texts(o["lists"] ?? [], "lists").map((key) => {
    const url = catalog[key];
    if (typeof url !== "string" || !url.startsWith("https://")) throw new InputError("“{name}”: list “{key}” has no https address", { name, key });
    return url;
  });
  return { name, networks, lists, filtering: o["filtering"] !== false };
}

export function parseSchedule(raw: unknown, known: Set<string>): Schedule {
  const o = dictionary(raw, "schedule");
  const name = text(o["name"], "schedule name");
  const profiles = texts(o["profiles"], "profiles");
  const unknown = profiles.find((p) => !known.has(p));
  if (unknown) throw new InputError("“{name}”: unknown profile “{profile}”", { name, profile: unknown });
  const days = array(o["days"] ?? [], "days").map((day) => {
    if (!Number.isInteger(day) || Number(day) < 0 || Number(day) > 6) throw new InputError("“{name}”: invalid day {day}", { name, day: String(day) });
    return Number(day);
  });
  const start = text(o["start"], "start");
  const end = text(o["end"], "end");
  if (!TIME.test(start) || !TIME.test(end)) throw new InputError("“{name}”: invalid times", { name });
  // Inactive by default: nothing gets blocked without a deliberate action.
  return { name, active: o["active"] === true, profiles, applications: texts(o["applications"], "applications"), days, start, end };
}

/** Accepts Technitium's notation: 10.0.0.0/24 or [fd00::]/8. */
export function isNetwork(value: string): boolean {
  const m = /^(?:\[([^\]]+)\]|([^/[\]]+))\/(\d{1,3})$/.exec(value);
  if (!m) return false;
  const [address, version] = m[1] ? [m[1], 6] : [m[2] ?? "", 4];
  return isIP(address) === version && Number(m[3]) <= (version === 6 ? 128 : 32);
}

export function dictionary(v: unknown, what: string): Dictionary {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new InputError("{what}: object expected", { what });
  return v as Dictionary;
}

function array(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new InputError("{what}: list expected", { what });
  return v;
}

export function text(v: unknown, what: string): string {
  if (typeof v !== "string" || v.trim() === "") throw new InputError("{what}: text expected", { what });
  return v.trim();
}

export function texts(v: unknown, what: string): string[] {
  return array(v, what).map((x) => text(x, what));
}
