import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadApplications, mergeCatalog } from "./applications.ts";
import { backUp } from "./backups.ts";
import { saveSchedule, type Draft } from "./changes.ts";
import { readConfiguration } from "./configuration.ts";
import { Diagnosis, type Context, type Verdict } from "./diagnosis.ts";
import { InputError, type Values } from "./errors.ts";
import { blockedBySchedule, buildView, reconcile, sameBlocking, type View } from "./filtering.ts";
import { lift, restore } from "./lift.ts";
import { loadLists, loadTemplates, type List, type Template } from "./lists.ts";
import { rangesOf } from "./networks.ts";
import { readBlocking, writeBlocking, type BlockingConfig } from "./profiles.ts";
import { applySafeSearch, loadEngines, prepareSafeSearch, type Engines } from "./safe-search.ts";
import { readState, writeState, type State } from "./state.ts";
import { Technitium } from "./technitium.ts";

const MINUTE = 60_000;
const WEEK = 7 * 24 * 60 * MINUTE;
/** Kept even while the filtering is lifted. */
const VITAL_LIST = "threats";

export interface EngineSettings {
  technitiumUrl: string;
  dataDir: string;
  tokenPath: string;
  profilesPath: string;
  /** Folder of the catalogs shipped with the image. */
  catalogs: string;
}

/** A message to translate on the page. */
export interface Message {
  template: string;
  values?: Values;
}

/** The view, and what changes by itself with time. */
export interface CurrentView extends View {
  /** Applications a schedule blocks at this moment, by profile. */
  running: Record<string, string[]>;
  time: { day: number; minutes: number };
  /** Profile whose filtering is lifted for troubleshooting. */
  lifted?: string;
  /** Why schedules are not running, absent otherwise. */
  alert?: Message;
}

/** The only place that writes: page requests and schedules go one after the other. */
export class Engine {
  readonly #settings: EngineSettings;
  readonly #statePath: string;
  readonly #lists: List[];
  readonly #templates: Template[];
  readonly #engines: Engines;
  readonly #diagnosis = new Diagnosis();
  #queue: Promise<unknown> = Promise.resolve();
  #lift: { profile: string; end: number } | undefined;
  #nextCatalog = 0;
  #alert: Message | undefined = { template: "Schedules are starting." };

  constructor(settings: EngineSettings) {
    this.#settings = settings;
    this.#statePath = join(settings.dataDir, "state.json");
    this.#lists = loadLists(join(settings.catalogs, "lists.json"));
    this.#templates = loadTemplates(join(settings.catalogs, "templates.json"), this.#lists);
    this.#engines = loadEngines(join(settings.catalogs, "safe-search.json"));
    readState(this.#statePath);
  }

  start(): void {
    const run = async (): Promise<void> => {
      await this.updateCatalog();
      await this.applySchedules();
      // Right after the minute changes, so that a slot starts on time.
      setTimeout(() => void run(), MINUTE - (Date.now() % MINUTE) + 200);
    };
    void run();
  }

  read(dns: Technitium): Promise<CurrentView> {
    return this.#inTurn(async () => this.#view(restore(await readBlocking(dns)), readState(this.#statePath)));
  }

  /** What happens to each domain, for all profiles or the given ones. Outside the queue: reading lists can take time. */
  async explain(dns: Technitium, domains: string[], profiles?: string[]): Promise<Verdict[][]> {
    return this.#diagnosis.explain(await this.#context(dns), domains, profiles);
  }

  /** What a profile normally does with each name and the aliases it leads to. */
  async explainChains(dns: Technitium, chains: string[][], profile: string): Promise<Verdict[]> {
    return this.#diagnosis.explainChains(await this.#context(dns), chains, profile);
  }

  /** Lifts the filtering of a profile until `end`. Returns the networks of every profile. */
  lift(dns: Technitium, profile: string, end: number): Promise<Record<string, string>> {
    return this.#inTurn(async () => {
      const inPlace = await readBlocking(dns);
      const config = restore(inPlace);
      if (!config.groups.some((g) => g.name === profile)) throw new InputError("profile “{name}” no longer exists", { name: profile }, 404);
      this.#lift = { profile, end };
      await this.#write(dns, inPlace, config);
      return config.networkGroupMap;
    });
  }

  restore(dns: Technitium): Promise<void> {
    return this.#inTurn(async () => {
      this.#lift = undefined;
      const inPlace = await readBlocking(dns);
      await this.#write(dns, inPlace, restore(inPlace));
    });
  }

  change(dns: Technitium, version: string, edit: (d: Draft) => void): Promise<CurrentView> {
    return this.#inTurn(async () => {
      const inPlace = await readBlocking(dns);
      const config = restore(inPlace);
      const state = readState(this.#statePath);
      if (buildView(config, state, this.#lists, this.#templates).version !== version) {
        throw new InputError("The settings changed in the meantime. The page is up to date, make the change again.", {}, 409);
      }
      const d: Draft = { config: structuredClone(config), state: structuredClone(state), catalog: this.#lists, templates: this.#templates };
      edit(d);
      // Only the signed-in person may add zones: the account of the schedules cannot.
      if (d.state.safeSearch.some((p) => !state.safeSearch.includes(p))) {
        await prepareSafeSearch(dns, this.#engines);
        d.state.safeSearchReady = true;
      }
      backUp(join(this.#settings.dataDir, "backups"), { config, state });
      return this.#view(...(await this.#save(dns, inPlace, state, d)));
    });
  }

  /** Brings Technitium in line with the time. Only writes if something changes. */
  async applySchedules(): Promise<void> {
    let alert: Message | undefined;
    try {
      if (existsSync(this.#settings.tokenPath)) {
        const dns = new Technitium(this.#settings.technitiumUrl, readFileSync(this.#settings.tokenPath, "utf8").trim());
        await this.#inTurn(async () => {
          const inPlace = await readBlocking(dns);
          const state = readState(this.#statePath);
          await this.#save(dns, inPlace, state, { config: restore(inPlace), state });
        });
      } else {
        alert = { template: "Schedules are stopped: run “family prepare”." };
      }
    } catch (e) {
      alert = { template: "Schedules are stopped: {reason}", values: { reason: message(e) } };
    }
    const text = JSON.stringify(alert);
    if (alert && text !== JSON.stringify(this.#alert)) console.error(alert.values?.["reason"] ?? alert.template);
    this.#alert = alert;
  }

  /** At startup, then once a week. Without a network, the current catalog stays valid and the next attempt is an hour later. */
  async updateCatalog(): Promise<void> {
    if (Date.now() < this.#nextCatalog) return;
    try {
      const received = await loadApplications(join(this.#settings.catalogs, "applications.json"));
      await this.#inTurn(async () => {
        const state = readState(this.#statePath);
        state.applications = mergeCatalog(state.applications, received);
        if (!state.schedulesImported) this.#importSchedules(state);
        writeState(this.#statePath, state);
      });
      this.#nextCatalog = Date.now() + WEEK;
    } catch (e) {
      console.error(`Application catalog not updated: ${message(e)}`);
      this.#nextCatalog = Date.now() + 60 * MINUTE;
    }
  }

  #context(dns: Technitium): Promise<Context> {
    return this.#inTurn(async () => ({ config: restore(await readBlocking(dns)), state: readState(this.#statePath), catalog: this.#lists }));
  }

  /** On the very first start: takes the schedules of the profile file, where "Category - Name" stands for an application. */
  #importSchedules(state: State): void {
    state.schedulesImported = true;
    if (!existsSync(this.#settings.profilesPath)) return;
    const { profiles, schedules } = readConfiguration(this.#settings.profilesPath);
    const ids = new Map(state.applications.map((a) => [`${a.category} - ${a.name}`, a.id]));
    const config = { networkGroupMap: {}, groups: profiles.map((p) => ({ name: p.name })) };
    for (const s of schedules) {
      const applications = s.applications.flatMap((name) => ids.get(name) ?? []);
      try {
        saveSchedule({ config, state, catalog: [], templates: [] }, { ...s, applications });
      } catch (e) {
        console.error(`Schedule "${s.name}" not imported: ${message(e)}`);
      }
    }
  }

  /** @param inPlace the configuration now in Technitium, lift included */
  async #save(dns: Technitium, inPlace: BlockingConfig, stateBefore: State, d: Pick<Draft, "config" | "state">): Promise<[BlockingConfig, State]> {
    const after = reconcile(d.config, d.state, new Date());
    if (!sameBlocking(inPlace, this.#withLift(after.config))) {
      // If power fails between the two writes, no domain placed here is taken for one added by hand.
      writeState(this.#statePath, { ...stateBefore, applied: merge(stateBefore.applied, after.state.applied) });
      await this.#write(dns, inPlace, after.config);
    }
    if (JSON.stringify(after.state) !== JSON.stringify(readState(this.#statePath))) writeState(this.#statePath, after.state);
    if (after.state.safeSearchReady) await applySafeSearch(dns, this.#safeSearchRanges(after.config, after.state));
    return [after.config, after.state];
  }

  /** A profile whose filtering is off lets everything through, search results included. */
  #safeSearchRanges(config: BlockingConfig, state: State): string[] {
    const filtered = config.groups.filter((g) => g.enableBlocking !== false).map((g) => g.name);
    return rangesOf(state.safeSearch.filter((p) => filtered.includes(p)), config.networkGroupMap);
  }

  async #write(dns: Technitium, inPlace: BlockingConfig, wanted: BlockingConfig): Promise<void> {
    const config = this.#withLift(wanted);
    if (!sameBlocking(inPlace, config)) await writeBlocking(dns, config);
  }

  /** Once `end` has passed, the next write or the next minute restores the filtering by itself. */
  #withLift(config: BlockingConfig): BlockingConfig {
    if (!this.#lift || Date.now() >= this.#lift.end) return config;
    return lift(config, this.#lift.profile, this.#lists.filter((l) => l.key === VITAL_LIST).map((l) => l.url));
  }

  #view(config: BlockingConfig, state: State): CurrentView {
    const now = new Date();
    const lifted = this.#lift && now.getTime() < this.#lift.end ? this.#lift.profile : undefined;
    return {
      ...buildView(config, state, this.#lists, this.#templates),
      running: Object.fromEntries(config.groups.map((g) => [g.name, blockedBySchedule(state, g.name, now)])),
      time: { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() },
      ...(lifted ? { lifted } : {}),
      ...(this.#alert ? { alert: this.#alert } : {}),
    };
  }

  #inTurn<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(task);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}

function merge(a: Record<string, string[]>, b: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, [...new Set([...(a[k] ?? []), ...(b[k] ?? [])])]]));
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
