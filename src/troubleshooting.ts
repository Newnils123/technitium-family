import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Engine } from "./engine.ts";
import { InputError } from "./errors.ts";
import { profileOf } from "./networks.ts";
import { Technitium } from "./technitium.ts";

const EXPORTER = "Log Exporter";
const DURATION = 5 * 60_000;
const MINUTE = 60_000;
/** Beyond this, the device is too noisy for the rest to help. */
const MAX_REFUSALS = 300;

export const REPORT_PATH = "report";
/** Path used up to 0.4: a crash just before the update may have left it active. */
const OLD_REPORT_PATH = "releve";

export interface Refusal {
  domain: string;
  /** DNS aliases behind this name, in order. */
  aliases: string[];
  /** True if Technitium refused it although the filtering is lifted. */
  refused: boolean;
  device: string;
  count: number;
  last: number;
}

interface Session {
  profile: string;
  map: Record<string, string>;
  secret: Buffer;
  start: number;
  end: number;
  refusals: Map<string, Refusal>;
  timer: NodeJS.Timeout;
  dns: Technitium;
}

interface ExporterConfig {
  http?: { endpoint?: string; headers?: Record<string, string>; enabled?: boolean };
  [key: string]: unknown;
}

type Filtering = Pick<Engine, "lift" | "restore" | "explainChains">;

/**
 * Lifts the filtering of a profile for 5 minutes and shows what it would have blocked, to also see the
 * sites requested after the first refusal. Technitium sends its queries here through its "Log Exporter"
 * app. Only sites that would be blocked stay in memory, until the end: nothing is written, and the
 * requests of other profiles are thrown away as soon as they arrive.
 */
export class Troubleshooting {
  readonly #technitiumUrl: string;
  readonly #tokenPath: string;
  readonly #pageUrl: string | undefined;
  readonly #filtering: Filtering;
  #session: Session | undefined;

  /** @param pageUrl address of this page as seen by Technitium; without it, troubleshooting is unavailable. */
  constructor(filtering: Filtering, technitiumUrl: string, tokenPath: string, pageUrl: string | undefined) {
    this.#filtering = filtering;
    this.#technitiumUrl = technitiumUrl;
    this.#tokenPath = tokenPath;
    this.#pageUrl = pageUrl?.replace(/\/+$/, "");
  }

  /** Stops an export left active by a sudden stop, at startup then every minute. */
  watch(): void {
    const check = (): void => void this.#stopForgottenExport().catch((e: unknown) => console.error(`Troubleshooting: ${String(e)}`));
    check();
    setInterval(check, MINUTE);
  }

  get available(): boolean {
    return Boolean(this.#pageUrl);
  }

  get current(): { profile: string; remaining: number; refusals: Refusal[] } | undefined {
    const s = this.#session;
    if (!s) return undefined;
    return { profile: s.profile, remaining: Math.max(0, s.end - Date.now()), refusals: [...s.refusals.values()].sort((a, b) => b.last - a.last) };
  }

  async start(dns: Technitium, profile: string): Promise<void> {
    if (!this.available) throw new InputError("Live troubleshooting needs the PAGE_URL variable.", {}, 503);
    // Without this account, a crash would leave the filtering lifted.
    if (!this.#scheduleAccess()) throw new InputError("Run “family prepare” first: its account restores the filtering after a crash.", {}, 503);
    const secret = randomBytes(32).toString("base64url");
    const start = Date.now();
    await this.#setExport(dns, secret);
    let map: Record<string, string>;
    try {
      map = await this.#filtering.lift(dns, profile, start + DURATION);
    } catch (e) {
      await this.stop();
      throw e;
    }
    this.#forget();
    const timer = setTimeout(() => void this.stop().catch((e: unknown) => console.error(`Troubleshooting: ${String(e)}`)), DURATION).unref();
    this.#session = { profile, map, secret: Buffer.from(secret), start, end: start + DURATION, refusals: new Map(), timer, dns };
  }

  async stop(): Promise<void> {
    const dns = this.#session?.dns;
    this.#forget();
    // The account of the schedules stays valid if the person has signed out in the meantime.
    const access = this.#scheduleAccess() ?? dns;
    if (!access) return;
    try {
      await this.#filtering.restore(access);
    } finally {
      await this.#setExport(access, undefined);
    }
  }

  /** DNS queries sent by Technitium. Refuses at once a delivery without the right secret; sorting follows. */
  receive(authorization: string | undefined, body: unknown): Promise<void> {
    const s = this.#session;
    const received = Buffer.from(authorization?.replace(/^Bearer /, "") ?? "");
    if (!s || received.length !== s.secret.length || !timingSafeEqual(received, s.secret)) throw new InputError("Request refused.", {}, 403);
    if (!Array.isArray(body)) throw new InputError("{what}: list expected", { what: "report" });
    return this.#sort(s, body);
  }

  /** Only keeps what the profile normally blocks, or what Technitium refused. */
  async #sort(s: Session, lines: unknown[]): Promise<void> {
    // Technitium may still send the end of a previous session.
    const queries = lines.map(readQuery).filter((q) => q !== undefined && q.at >= s.start && profileOf(q.device, s.map) === s.profile) as Query[];
    if (queries.length === 0) return;
    const verdicts = await this.#filtering.explainChains(this.#scheduleAccess() ?? s.dns, queries.map((q) => [q.domain, ...q.aliases]), s.profile);
    if (this.#session !== s) return;
    queries.forEach(({ domain, aliases, device, at, refused }, i) => {
      const key = `${device} ${domain}`;
      const known = s.refusals.get(key);
      if (!known && ((!refused && verdicts[i]?.outcome !== "blocked") || s.refusals.size >= MAX_REFUSALS)) return;
      s.refusals.set(key, {
        domain,
        device,
        aliases: aliases.length > 0 ? aliases : (known?.aliases ?? []),
        refused: at >= (known?.last ?? 0) ? refused : known?.refused === true,
        count: (known?.count ?? 0) + 1,
        last: Math.max(at, known?.last ?? 0),
      });
    });
  }

  #forget(): void {
    if (this.#session) clearTimeout(this.#session.timer);
    this.#session = undefined;
  }

  #scheduleAccess(): Technitium | undefined {
    return existsSync(this.#tokenPath) ? new Technitium(this.#technitiumUrl, readFileSync(this.#tokenPath, "utf8").trim()) : undefined;
  }

  async #stopForgottenExport(): Promise<void> {
    if (!this.available || this.#session) return;
    const dns = this.#scheduleAccess();
    if (dns && (await exporterInstalled(dns))) await this.#setExport(dns, undefined);
  }

  /** Starts the export with this secret, or stops it. The other settings of Log Exporter do not change. */
  async #setExport(dns: Technitium, secret: string | undefined): Promise<void> {
    if (!(await exporterInstalled(dns))) throw new InputError("Install the “{app}” app in Technitium first.", { app: EXPORTER }, 503);
    const { config } = await dns.call<{ config: string | null }>("apps/config/get", { name: EXPORTER });
    const current = JSON.parse(config ?? "{}") as ExporterConfig;
    const ours = [REPORT_PATH, OLD_REPORT_PATH].some((path) => current.http?.endpoint === `${this.#pageUrl}/api/${path}`);
    if (current.http?.enabled && !ours) {
      if (secret === undefined) return;
      throw new InputError("“{app}” already sends its data elsewhere: troubleshooting is not possible.", { app: EXPORTER }, 409);
    }
    // A session started during this read keeps its export.
    if (secret === undefined && (!current.http?.enabled || this.#session)) return;
    const http = { endpoint: `${this.#pageUrl}/api/${REPORT_PATH}`, headers: secret === undefined ? {} : { Authorization: `Bearer ${secret}` }, enabled: secret !== undefined };
    await dns.call("apps/config/set", { name: EXPORTER, config: JSON.stringify({ ...current, http }, null, 2) });
  }
}

async function exporterInstalled(dns: Technitium): Promise<boolean> {
  const { apps } = await dns.call<{ apps: { name: string }[] }>("apps/list");
  return apps.some((a) => a.name === EXPORTER);
}

interface Query {
  domain: string;
  aliases: string[];
  device: string;
  at: number;
  refused: boolean;
}

/** A line of Log Exporter holds the query as JSON in "MessageTemplate". */
function readQuery(line: unknown): Query | undefined {
  try {
    const q = JSON.parse((line as { MessageTemplate: string }).MessageTemplate) as {
      timestamp?: string;
      responseType?: string;
      clientIp?: string;
      question?: { questionName?: string };
      answers?: { recordType?: string; recordData?: string }[];
    };
    const name = (n: string | undefined): string => n?.toLowerCase().replace(/\.$/, "") ?? "";
    const domain = name(q.question?.questionName);
    if (!domain || !q.clientIp) return undefined;
    const aliases = (q.answers ?? []).filter((a) => a.recordType === "CNAME").map((a) => name(a.recordData)).filter(Boolean);
    return { domain, aliases, device: q.clientIp, at: Date.parse(q.timestamp ?? "") || 0, refused: q.responseType === "Blocked" };
  } catch {
    return undefined;
  }
}
