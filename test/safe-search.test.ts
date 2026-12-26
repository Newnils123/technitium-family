import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { after, beforeEach, test } from "node:test";
import { updateProfile } from "../src/changes.ts";
import { Engine } from "../src/engine.ts";
import { newGroup } from "../src/profiles.ts";
import { loadEngines, prepareSafeSearch } from "../src/safe-search.ts";
import { Technitium } from "../src/technitium.ts";

const CATALOGS = join(import.meta.dirname, "../config");
const ENGINES = { "strict.bing.com": ["www.bing.com"], "forcesafesearch.google.com": ["www.google.com", "www.google.fr"] };

let configs: Record<string, string>;
let zones: Map<string, { type: string; target?: string }>;
let canModifyZones: boolean;
let writes: number;

beforeEach(() => {
  const groups = ["Lou", "Others"].map((name) => newGroup({ name, lists: [], filtering: true }));
  configs = { "Advanced Blocking": JSON.stringify({ networkGroupMap: { "10.0.1.0/24": "Lou", "10.0.1.7/32": "Others" }, groups }) };
  zones = new Map();
  canModifyZones = true;
  writes = 0;
});

/** Enough of Technitium's API to follow what SafeSearch does to it. */
function answer(path: string, p: URLSearchParams): object {
  const name = p.get("name") ?? "";
  const zone = p.get("zone") ?? "";
  switch (path) {
    case "apps/list": return { apps: Object.keys(configs).map((n) => ({ name: n })) };
    case "apps/listStoreApps": return { storeApps: [{ name: "Split Horizon", url: "https://example.org/app.zip" }] };
    case "apps/downloadAndInstall": configs[name] = JSON.stringify({ networks: { "custom-networks": ["172.16.1.0/24"] }, groups: [] }); return {};
    case "apps/config/get": return { config: configs[name] ?? null };
    case "apps/config/set": configs[name] = p.get("config") ?? ""; writes++; return {};
    case "zones/list": return { zones: [...zones].map(([n, z]) => ({ name: n, type: z.type })) };
    case "zones/create": zones.set(zone, { type: p.get("type") ?? "" }); return {};
    case "zones/records/get": return { records: zones.get(zone)?.target ? [{ type: "APP" }] : [] };
    case "zones/records/add": Object.assign(zones.get(zone) ?? {}, { target: (JSON.parse(p.get("recordData") ?? "") as { safesearch: string }).safesearch }); return {};
    default: throw new Error(path);
  }
}

const fake = createServer(async (req, res) => {
  const path = (req.url ?? "").slice(5);
  const p = new URLSearchParams(await text(req));
  if (path === "user/session/get") return res.end(JSON.stringify({ status: "ok", info: { permissions: { Zones: { canModify: canModifyZones } } } }));
  res.end(JSON.stringify({ status: "ok", response: answer(path, p) }));
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
after(() => fake.close());

const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
const dns = new Technitium(url, "x");
const ranges = () => (JSON.parse(configs["Split Horizon"] ?? "{}") as { networks?: Record<string, string[]> }).networks?.["safesearch"];

function newEngine(): Engine {
  const dataDir = mkdtempSync(join(tmpdir(), "family-"));
  return new Engine({ technitiumUrl: url, dataDir, tokenPath: join(dataDir, "absent"), profilesPath: join(dataDir, "absent"), catalogs: CATALOGS });
}

async function set(engine: Engine, changes: object) {
  const view = await engine.read(dns);
  return engine.change(dns, view.version, (d) => updateProfile(d, "Lou", { ...view.profiles[0], ...changes }));
}

test("prepares Technitium once, and never touches a zone made for something else", async () => {
  zones.set("www.bing.com", { type: "Primary" }).set("www.google.fr", { type: "Forwarder" });
  await prepareSafeSearch(dns, ENGINES);
  await prepareSafeSearch(dns, ENGINES);
  assert.deepEqual(Object.fromEntries(zones), {
    "www.bing.com": { type: "Primary" },
    "www.google.fr": { type: "Forwarder", target: "forcesafesearch.google.com" },
    "www.google.com": { type: "Forwarder", target: "forcesafesearch.google.com" },
  });
});

test("only the devices of the profile get SafeSearch, and the switch turns it off again", async () => {
  const engine = newEngine();
  await set(engine, { lists: [] });
  assert.equal(configs["Split Horizon"], undefined);

  const view = await set(engine, { safeSearch: true });
  assert.deepEqual(view.profiles.map((p) => p.safeSearch), [true, false]);
  assert.ok(ranges()?.includes("10.0.1.128/25") && !ranges()?.includes("10.0.1.0/24"));
  assert.ok(zones.has("www.google.ch"));
  assert.deepEqual((JSON.parse(configs["Split Horizon"] ?? "") as { networks: object }).networks, { "custom-networks": ["172.16.1.0/24"], safesearch: ranges() });

  const before = writes;
  await set(engine, {});
  assert.equal(writes, before);

  await set(engine, { filtering: false });
  assert.deepEqual(ranges(), []);
  await set(engine, { filtering: true, networks: [{ address: "10.0.5.0/24" }] });
  assert.deepEqual(ranges(), ["10.0.5.0/24"]);
  await set(engine, { safeSearch: false });
  assert.deepEqual(ranges(), []);
});

test("without the right to add zones, nothing changes and the reason is given", async () => {
  canModifyZones = false;
  const engine = newEngine();
  await assert.rejects(set(engine, { safeSearch: true }), /modify zones/);
  assert.equal((await engine.read(dns)).profiles[0]?.safeSearch, false);
  assert.equal(zones.size, 0);
});

test("each search engine name appears once", () => {
  const names = Object.values(loadEngines(join(CATALOGS, "safe-search.json"))).flat();
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length > 150);
});
