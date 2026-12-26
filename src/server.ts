import { readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import * as changes from "./changes.ts";
import { dictionary, text } from "./configuration.ts";
import { normalizeDomain } from "./domains.ts";
import type { Engine } from "./engine.ts";
import { InputError } from "./errors.ts";
import type { Sessions } from "./sessions.ts";
import { TechnitiumError, type Technitium } from "./technitium.ts";
import { REPORT_PATH, type Troubleshooting } from "./troubleshooting.ts";

// The __Host- prefix requires HTTPS and ties the cookie to this exact site name.
const COOKIE = "__Host-family";
const MAX_BODY = 512 * 1024;
/** A report holds 10 seconds of DNS queries from the whole home. */
const MAX_REPORT = 16 * 1024 * 1024;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const PROTECTIONS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

type Change = (d: changes.Draft, body: unknown, id: string) => void;

/** "METHOD resource", followed by "/:" when an identifier is expected. */
const CHANGES: Record<string, Change> = {
  "POST allowed-sites": (d, body) => changes.allowSite(d, body),
  "POST profiles": (d, body) => changes.createProfile(d, body),
  "PUT profiles/:": (d, body, id) => changes.updateProfile(d, id, body),
  "DELETE profiles/:": (d, _, id) => changes.deleteProfile(d, id),
  "PUT template/:": (d, body, id) => changes.applyTemplate(d, id, body),
  "PUT default-profile/:": (d, _, id) => changes.chooseDefaultProfile(d, id),
  "POST applications": (d, body) => changes.createApplication(d, body),
  "PUT applications/:": (d, body, id) => changes.updateApplication(d, id, body),
  "DELETE applications/:": (d, _, id) => changes.deleteApplication(d, id),
  "POST schedules": (d, body) => changes.saveSchedule(d, body),
  "PUT schedules/:": (d, body, id) => changes.saveSchedule(d, body, id),
  "DELETE schedules/:": (d, _, id) => changes.deleteSchedule(d, id),
  "POST lists": (d, body) => changes.addList(d, body),
  "DELETE lists": (d, body) => changes.deleteList(d, body),
};

export interface Services {
  engine: Engine;
  sessions: Sessions;
  troubleshooting: Troubleshooting;
  /** Name shown on the page. */
  name: string;
  /** Language of the page. Without it, the one of the browser. */
  language?: string | undefined;
}

export function buildServer(services: Services, pageFolder: string): Server {
  const page = readPage(pageFolder);
  return createServer((req, res) => {
    for (const [key, value] of Object.entries(PROTECTIONS)) res.setHeader(key, value);
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    if (path.startsWith("/api/")) {
      answer(services, req, res, path.slice(5)).catch((e: unknown) => fail(res, e));
      return;
    }
    const file = page.get(path === "/" ? "/index.html" : path);
    if (!file || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-cache" }).end(file.content);
  });
}

async function answer({ engine, sessions, troubleshooting, name, language }: Services, req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const [resource = "", id] = path.split("/").map(decode);
  const sessionId = readCookie(req);

  if (req.method === "GET" && path === "health") return send(res, { name, language });
  if (req.method !== "GET") checkOrigin(req);

  if (req.method === "POST" && path === "sign-in") {
    const o = dictionary(await readBody(req), "request");
    const code = typeof o["code"] === "string" && o["code"].trim() ? o["code"].trim() : undefined;
    const password = o["password"];
    if (typeof password !== "string") throw new InputError("{what}: text expected", { what: "password" });
    const session = await sessions.open(text(o["user"], "name"), password, code);
    await sessions.close(sessionId);
    res.setHeader("Set-Cookie", `${COOKIE}=${session}; Path=/; HttpOnly; Secure; SameSite=Strict`);
    return send(res, {});
  }

  if (req.method === "POST" && path === REPORT_PATH) {
    // Technitium does not wait for the sorting: reading a list can take time.
    troubleshooting.receive(req.headers.authorization, await readBody(req, MAX_REPORT)).catch((e: unknown) => console.error(`Troubleshooting: ${String(e)}`));
    return send(res, {});
  }

  const dns = sessions.find(sessionId);
  if (!dns) throw new InputError("Sign in to continue.", {}, 401);
  if (req.method === "POST" && path === "sign-out") {
    await sessions.close(sessionId);
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
    return send(res, {});
  }
  if (req.method === "GET" && path === "state") return send(res, await engine.read(dns));

  if (req.method === "POST" && path === "diagnosis") {
    const domain = normalizeDomain(text(dictionary(await readBody(req), "request")["domain"], "site"));
    const [verdicts] = await engine.explain(dns, [domain]);
    return send(res, { domain, verdicts });
  }
  if (resource === "troubleshooting" && id === undefined) {
    if (req.method === "POST") {
      await requireModify(dns);
      await troubleshooting.start(dns, text(dictionary(await readBody(req), "request")["profile"], "profile"));
    } else if (req.method === "DELETE") {
      await requireModify(dns);
      await troubleshooting.stop();
    } else if (req.method !== "GET") throw new InputError("Unknown address.", {}, 404);
    return send(res, await readTroubleshooting(engine, troubleshooting, dns));
  }

  const change = CHANGES[`${req.method} ${resource}${id === undefined ? "" : "/:"}`];
  if (!change) throw new InputError("Unknown address.", {}, 404);
  await requireModify(dns);
  const { version, value } = dictionary(await readBody(req), "request");
  send(res, await engine.change(dns, text(version, "version"), (d) => change(d, value, id ?? "")));
}

async function requireModify(dns: Technitium): Promise<void> {
  if (!(await dns.canModify("Apps"))) throw new InputError("This account can see the settings but not change them.", {}, 403);
}

/** The current refusals, each with its reason according to the settings of the moment. */
async function readTroubleshooting(engine: Engine, { available, current }: Troubleshooting, dns: Technitium): Promise<unknown> {
  if (!current) return { available };
  const verdicts = await engine.explainChains(dns, current.refusals.map((r) => [r.domain, ...r.aliases]), current.profile);
  return { available, current: { ...current, refusals: current.refusals.map((r, i) => ({ ...r, verdict: verdicts[i] })) } };
}

/** Refuses requests started by another site, on top of the SameSite cookie. */
function checkOrigin(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"];
  const json = req.headers["content-type"]?.startsWith("application/json");
  if ((site !== undefined && site !== "same-origin") || !json) throw new InputError("Request refused.", {}, 403);
}

async function readBody(req: IncomingMessage, maximum = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maximum) throw new InputError("Request too large.", {}, 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new InputError("Unreadable request.");
  }
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new InputError("Unreadable address.");
  }
}

function readCookie(req: IncomingMessage): string | undefined {
  const pairs = (req.headers.cookie ?? "").split(";").map((p) => p.trim().split("="));
  return pairs.find(([key]) => key === COOKIE)?.[1];
}

function send(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(value));
}

/** Errors are sent as a template and its values, so that the page can translate them. */
function fail(res: ServerResponse, e: unknown): void {
  if (e instanceof InputError) return send(res, { error: { template: e.template, values: e.values } }, e.status);
  if (e instanceof TechnitiumError && e.status === "invalid-token") return send(res, { error: { template: "The session has expired." } }, 401);
  const message = e instanceof Error ? e.message : String(e);
  console.error(`Error: ${message}`);
  send(res, { error: { template: e instanceof TechnitiumError ? message : "Technitium does not answer. Check that it is running." } }, 502);
}

function readPage(folder: string): Map<string, { type: string; content: Buffer }> {
  return new Map(
    readdirSync(folder).flatMap((f) => {
      const type = TYPES[extname(f)];
      return type ? [[`/${f}`, { type, content: readFileSync(join(folder, f)) }] as const] : [];
    }),
  );
}
