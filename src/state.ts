import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Application } from "./applications.ts";
import type { Schedule } from "./configuration.ts";
import type { List } from "./lists.ts";
import { migrateState } from "./migration.ts";

export interface SavedSchedule extends Schedule {
  id: string;
}

/** What Technitium cannot remember. Profiles, networks, lists and sites stay there. */
export interface State {
  version: 2;
  applications: Application[];
  /** Applications blocked at all times, by profile. */
  blocked: Record<string, string[]>;
  schedules: SavedSchedule[];
  /** Lists added to the catalog by hand. */
  lists: List[];
  /** Name given to each network or device. */
  notes: Record<string, string>;
  /** Domains placed in Technitium by this program, as opposed to those added by hand. */
  applied: Record<string, string[]>;
  /** Profiles whose search engines filter adult results. */
  safeSearch: string[];
  /** The zones and app that SafeSearch needs are in Technitium. */
  safeSearchReady?: boolean;
  schedulesImported?: boolean;
}

export function emptyState(): State {
  return { version: 2, applications: [], blocked: {}, schedules: [], lists: [], notes: {}, applied: {}, safeSearch: [] };
}

export function readState(path: string): State {
  if (!existsSync(path)) return emptyState();
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const state = raw["version"] === 1 ? migrateState(raw) : raw;
  if (state["version"] !== 2) throw new Error(`${path}: unknown version ${String(state["version"])}`);
  return { ...emptyState(), ...(state as Partial<State>) };
}

/** Writes next to the file, then renames: a power cut never leaves a half-written file. */
export function writeState(path: string, state: State): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.new`, JSON.stringify(state, null, 1), { mode: 0o600, flush: true });
  renameSync(`${path}.new`, path);
}
