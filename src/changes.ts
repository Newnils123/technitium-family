import { randomUUID } from "node:crypto";
import { dictionary, parseSchedule, text, texts, type Dictionary } from "./configuration.ts";
import { normalizeDomain, normalizeNetwork } from "./domains.ts";
import { InputError } from "./errors.ts";
import { DEFAULT_NETWORKS, knownLists, listUrl, manualSites } from "./filtering.ts";
import { FIELD, type List, type Template } from "./lists.ts";
import { newGroup, type BlockingConfig, type BlockingGroup } from "./profiles.ts";
import type { State } from "./state.ts";

/** Working copy: each function changes it in place, then the engine saves it. */
export interface Draft {
  config: BlockingConfig;
  state: State;
  catalog: List[];
  templates: Template[];
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,'’()&+-]{0,49}$/u;

export function createProfile(d: Draft, raw: unknown): void {
  const o = dictionary(raw, "profile");
  const name = freeName(o["name"], d.config.groups.map((g) => g.name));
  if (o["copy"] !== undefined) {
    const original = findGroup(d, text(o["copy"], "profile to copy"));
    d.config.groups.push({ ...structuredClone(original), name, blocked: manualSites(original, d.state) });
    d.state.blocked[name] = [...(d.state.blocked[original.name] ?? [])];
    setSafeSearch(d, name, d.state.safeSearch.includes(original.name));
    return;
  }
  d.config.groups.push(newGroup({ name, lists: [], filtering: true }));
  if (o["template"] !== undefined) applyTemplate(d, name, o);
}

/** Allows a site in several profiles at once. It leaves their sites blocked by hand. */
export function allowSite(d: Draft, raw: unknown): void {
  const o = dictionary(raw, "site");
  const domain = normalizeDomain(text(o["domain"], "site"));
  const names = texts(o["profiles"], "profiles");
  if (names.length === 0) throw new InputError("choose at least one profile");
  for (const g of names.map((name) => findGroup(d, name))) {
    const manual = new Set(manualSites(g, d.state));
    g.blocked = (g.blocked ?? []).filter((x) => x !== domain || !manual.has(x));
    g.allowed = [...new Set([...(g.allowed ?? []), domain])];
  }
}

/** Replaces the lists and applications of the profile. Devices, schedules and sites do not change. */
export function applyTemplate(d: Draft, name: string, raw: unknown): void {
  const key = text(dictionary(raw, "request")["template"], "template");
  const template = d.templates.find((t) => t.key === key);
  if (!template) throw new InputError("this template does not exist", {}, 404);
  changeLists(d, findGroup(d, name), template.lists);
  d.state.blocked[name] = d.state.applications.filter((a) => template.categories.includes(a.category)).map((a) => a.id);
}

export function updateProfile(d: Draft, old: string, raw: unknown): void {
  const g = findGroup(d, old);
  const o = dictionary(raw, "profile");
  const others = d.config.groups.filter((x) => x !== g).map((x) => x.name);
  const name = o["name"] === old ? old : freeName(o["name"], others);

  changeNetworks(d, old, o["networks"]);
  changeLists(d, g, texts(o["lists"], "lists"));
  g.enableBlocking = o["filtering"] === true;
  g.allowed = domains(o["allowed"]);
  // A site added by hand no longer belongs to the applications: it stays blocked after them.
  const blocked = domains(o["blocked"]);
  const placed = (d.state.applied[old] ?? []).filter((x) => !blocked.includes(x));
  g.blocked = [...blocked, ...placed];
  d.state.applied[old] = placed;
  d.state.blocked[old] = knownApplications(d, o["applications"]);
  setSafeSearch(d, old, o["safeSearch"] === true);
  if (name !== old) rename(d, g, name);
}

export function deleteProfile(d: Draft, name: string): void {
  const g = findGroup(d, name);
  const map = d.config.networkGroupMap;
  if (DEFAULT_NETWORKS.some((n) => map[n] === name)) {
    throw new InputError("“{name}” receives unknown devices: give this role to another profile first", { name });
  }
  for (const n of Object.keys(map)) if (map[n] === name) delete map[n];
  cleanNotes(d);
  d.config.groups.splice(d.config.groups.indexOf(g), 1);
  delete d.state.blocked[name];
  delete d.state.applied[name];
  setSafeSearch(d, name, false);
  for (const s of d.state.schedules) s.profiles = s.profiles.filter((p) => p !== name);
  // A schedule without a profile can no longer block anything.
  d.state.schedules = d.state.schedules.filter((s) => s.profiles.length > 0);
}

/** Gives unknown devices to a profile, that is networks 0.0.0.0/0 and [::]/0. */
export function chooseDefaultProfile(d: Draft, name: string): void {
  findGroup(d, name);
  for (const n of DEFAULT_NETWORKS) d.config.networkGroupMap[n] = name;
}

export function createApplication(d: Draft, raw: unknown): void {
  const a = { id: randomUUID(), name: "", category: "My groups", catalog: [], extras: [] };
  d.state.applications.push(a);
  updateApplication(d, a.id, raw);
}

export function updateApplication(d: Draft, id: string, raw: unknown): void {
  const a = d.state.applications.find((x) => x.id === id);
  if (!a) throw new InputError("this group no longer exists", {}, 404);
  const o = dictionary(raw, "group");
  if (a.catalog.length === 0) {
    a.name = freeName(o["name"], d.state.applications.filter((x) => x !== a).map((x) => x.name));
  }
  a.extras = domains(o["extras"]).filter((x) => !a.catalog.includes(x));
  if (a.catalog.length + a.extras.length === 0) throw new InputError("add at least one site to the group");
  const profiles = new Set(texts(o["profiles"], "profiles"));
  for (const { name } of d.config.groups) {
    const rest = (d.state.blocked[name] ?? []).filter((x) => x !== id);
    d.state.blocked[name] = profiles.has(name) ? [...rest, id] : rest;
  }
}

export function deleteApplication(d: Draft, id: string): void {
  const a = d.state.applications.find((x) => x.id === id);
  if (!a) throw new InputError("this group no longer exists", {}, 404);
  if (a.catalog.length > 0) throw new InputError("an application of the catalog cannot be deleted");
  const schedule = d.state.schedules.find((s) => s.applications.length === 1 && s.applications[0] === id);
  if (schedule) throw new InputError("schedule “{name}” only blocks this group: delete it first", { name: schedule.name });
  d.state.applications = d.state.applications.filter((x) => x !== a);
  for (const s of d.state.schedules) s.applications = s.applications.filter((x) => x !== id);
  for (const [profile, ids] of Object.entries(d.state.blocked)) d.state.blocked[profile] = ids.filter((x) => x !== id);
}

/** Creates the schedule, or replaces the one with this identifier. */
export function saveSchedule(d: Draft, raw: unknown, id?: string): void {
  const s = parseSchedule(raw, new Set(d.config.groups.map((g) => g.name)));
  if (s.profiles.length === 0) throw new InputError("choose at least one profile");
  if (s.applications.length === 0) throw new InputError("choose at least one application");
  s.applications = knownApplications(d, s.applications);
  const others = d.state.schedules.filter((x) => x.id !== id);
  if (others.some((x) => x.name.toLowerCase() === s.name.toLowerCase())) throw new InputError("“{name}” already exists", { name: s.name });
  if (id === undefined) {
    d.state.schedules.push({ id: randomUUID(), ...s });
    return;
  }
  const rank = d.state.schedules.findIndex((x) => x.id === id);
  if (rank < 0) throw new InputError("this schedule no longer exists", {}, 404);
  d.state.schedules[rank] = { id, ...s };
}

export function deleteSchedule(d: Draft, id: string): void {
  d.state.schedules = d.state.schedules.filter((s) => s.id !== id);
}

export function addList(d: Draft, raw: unknown): void {
  const o = dictionary(raw, "list");
  const known = knownLists(d.config, d.state, d.catalog);
  const name = freeName(o["name"], known.map((l) => l.name));
  const url = URL.parse(text(o["url"], "list address"));
  if (url?.protocol !== "https:" || url.username || url.password) throw new InputError("the list address must start with https://");
  if (known.some((l) => l.url === url.href && l.name !== name)) throw new InputError("this list is already in the catalog");
  d.state.lists.push({ name, url: url.href, format: o["format"] === "domains" ? "domains" : "adblock" });
}

export function deleteList(d: Draft, raw: unknown): void {
  const url = text(dictionary(raw, "list")["url"], "list address");
  if (!d.state.lists.some((l) => l.url === url)) throw new InputError("only a list added by hand can be deleted");
  d.state.lists = d.state.lists.filter((l) => l.url !== url);
  for (const g of d.config.groups) changeLists(d, g, urls(g).filter((u) => u !== url));
}

function setSafeSearch(d: Draft, profile: string, on: boolean): void {
  const others = d.state.safeSearch.filter((p) => p !== profile);
  d.state.safeSearch = on ? [...others, profile].sort() : others;
}

function changeNetworks(d: Draft, profile: string, raw: unknown): void {
  if (!Array.isArray(raw)) throw new InputError("{what}: list expected", { what: "networks" });
  const map = d.config.networkGroupMap;
  // Technitium accepts several spellings of one address, such as 10.0.0.5 and 10.0.0.5/32.
  const spellings = new Map(Object.keys(map).map((n) => [normalizeNetwork(n), n]));
  const wanted = new Map<string, string>();
  for (const n of raw as unknown[]) {
    const o: Dictionary = dictionary(n, "network");
    const normal = normalizeNetwork(text(o["address"], "address"));
    const address = spellings.get(normal) ?? normal;
    const owner = map[address];
    if (owner !== undefined && owner !== profile) throw new InputError("{address} already belongs to profile “{owner}”", { address, owner });
    wanted.set(address, typeof o["note"] === "string" ? o["note"].trim().slice(0, 60) : "");
  }
  for (const n of Object.keys(map)) {
    if (map[n] !== profile || wanted.has(n)) continue;
    if (DEFAULT_NETWORKS.includes(n)) throw new InputError("unknown devices must keep a profile");
    delete map[n];
  }
  for (const [address, note] of wanted) {
    map[address] = profile;
    if (note) d.state.notes[address] = note;
    else delete d.state.notes[address];
  }
  cleanNotes(d);
}

function cleanNotes(d: Draft): void {
  for (const n of Object.keys(d.state.notes)) if (!(n in d.config.networkGroupMap)) delete d.state.notes[n];
}

/** Settings specific to a list already there (an object rather than an address) are kept. */
function changeLists(d: Draft, g: BlockingGroup, wanted: string[]): void {
  const known = new Map(knownLists(d.config, d.state, d.catalog).map((l) => [l.url, l]));
  const present = new Set(urls(g));
  for (const field of Object.values(FIELD)) {
    g[field] = ((g[field] as unknown[] | undefined) ?? []).filter((e) => wanted.includes(listUrl(e)));
  }
  for (const url of new Set(wanted)) {
    if (present.has(url)) continue;
    const list = known.get(url);
    if (!list) throw new InputError("unknown list: add it to the catalog first");
    (g[FIELD[list.format]] as unknown[]).push(url);
  }
}

function urls(g: BlockingGroup): string[] {
  return Object.values(FIELD).flatMap((f) => ((g[f] as unknown[] | undefined) ?? []).map(listUrl));
}

function rename(d: Draft, g: BlockingGroup, name: string): void {
  const old = g.name;
  g.name = name;
  for (const map of [d.config.networkGroupMap, d.config["localEndPointGroupMap"] as Record<string, string> | undefined]) {
    for (const key of Object.keys(map ?? {})) if (map?.[key] === old) map[key] = name;
  }
  for (const table of [d.state.blocked, d.state.applied]) {
    const value = table[old];
    delete table[old];
    if (value) table[name] = value;
  }
  d.state.safeSearch = d.state.safeSearch.map((p) => (p === old ? name : p)).sort();
  for (const s of d.state.schedules) s.profiles = s.profiles.map((p) => (p === old ? name : p));
}

function findGroup(d: Draft, name: string): BlockingGroup {
  const g = d.config.groups.find((x) => x.name === name);
  if (!g) throw new InputError("profile “{name}” no longer exists", { name }, 404);
  return g;
}

function knownApplications(d: Draft, raw: unknown): string[] {
  const known = new Set(d.state.applications.map((a) => a.id));
  return [...new Set(texts(raw, "applications"))].filter((id) => known.has(id));
}

function domains(raw: unknown): string[] {
  return [...new Set(texts(raw, "sites").map(normalizeDomain))];
}

function freeName(raw: unknown, taken: string[]): string {
  const name = text(raw, "name");
  if (!NAME.test(name)) throw new InputError("name: 50 characters at most, letters, digits and simple punctuation");
  if (taken.some((p) => p.toLowerCase() === name.toLowerCase())) throw new InputError("“{name}” already exists", { name });
  return name;
}
