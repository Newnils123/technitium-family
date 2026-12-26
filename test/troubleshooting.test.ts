import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { text } from "node:stream/consumers";
import { Troubleshooting } from "../src/troubleshooting.ts";
import { lift, restore } from "../src/lift.ts";
import { allowSite } from "../src/changes.ts";
import { Engine } from "../src/engine.ts";
import { newGroup, type BlockingConfig } from "../src/profiles.ts";
import { Technitium } from "../src/technitium.ts";

const PAGE = "http://page:8080";
const configs: Record<string, string> = {};
let engine: Engine;
let installed: string[] = [];
const fake = createServer(async (req, res) => {
  const p = new URLSearchParams(await text(req));
  const name = p.get("name") ?? "";
  if (req.url === "/api/apps/config/set") configs[name] = p.get("config") ?? "";
  const response = req.url === "/api/apps/list" ? { apps: installed.map((name) => ({ name })) } : { config: configs[name] ?? null };
  res.end(JSON.stringify({ status: "ok", response }));
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
after(() => fake.close());

const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
const dataDir = mkdtempSync(join(tmpdir(), "family-"));
const token = join(dataDir, "token");
writeFileSync(token, "x");
const dns = new Technitium(url, "x");
const blocking = () => JSON.parse(configs["Advanced Blocking"] ?? "") as BlockingConfig;
const newEngine = () => new Engine({ technitiumUrl: url, dataDir, tokenPath: token, profilesPath: join(dataDir, "missing"), catalogs: join(import.meta.dirname, "../config") });
const exporter = () => (JSON.parse(configs["Log Exporter"] ?? "{}") as { http: { enabled: boolean; endpoint: string; headers: Record<string, string> }; file?: unknown }).http;
const line = (clientIp: string, questionName: string, responseType = "Blocked", at = Date.now(), aliases: string[] = []) => ({ MessageTemplate: JSON.stringify({ clientIp, responseType, timestamp: new Date(at).toISOString(), question: { questionName }, answers: aliases.map((recordData) => ({ recordType: "CNAME", recordData })) }) });

function prepare(http: object = { enabled: false, endpoint: "http://localhost:5000/logs", headers: {} }): Troubleshooting {
  installed = ["Advanced Blocking", "Log Exporter"];
  configs["Advanced Blocking"] = JSON.stringify({ networkGroupMap: { "0.0.0.0/0": "Others", "10.0.1.0/24": "Lou" }, groups: [{ name: "Lou", blocked: ["ads.com", "aliases.net"], allowed: ["ok.ads.com"] }, { name: "Others", blocked: [] }] });
  configs["Log Exporter"] = JSON.stringify({ maxQueueSize: 5, file: { enabled: false }, http });
  engine = newEngine();
  return new Troubleshooting(engine, url, token, PAGE);
}

test("only keeps what the profile blocks, then forgets everything", async () => {
  const d = prepare();
  await d.start(dns, "Lou");
  assert.deepEqual([exporter().enabled, exporter().endpoint], [true, `${PAGE}/api/report`]);
  const secret = exporter().headers["Authorization"];
  await d.receive(secret, [line("10.0.1.5", "Ads.com."), line("10.0.1.5", "ads.com"), line("10.0.1.5", "free.com", "Recursive"), line("10.0.1.5", "ok.ads.com", "Recursive"), line("10.0.1.5", "next.ads.com", "Recursive"),
    line("10.0.1.5", "www.site.com", "Cached", undefined, ["cdn.aliases.net.", "end.org."]), line("10.0.9.9", "other.com"), line("10.0.1.5", "before.com", "Blocked", Date.now() - 60_000), { MessageTemplate: "unreadable" }, null]);
  assert.deepEqual(d.current?.refusals.map(({ domain, count, refused }) => [domain, count, refused]).sort(), [["ads.com", 2, true], ["next.ads.com", 1, false], ["www.site.com", 1, false]]);
  const [v] = await engine.explainChains(dns, [["www.site.com", "cdn.aliases.net", "end.org"]], "Lou");
  assert.deepEqual([v?.outcome, v?.alias], ["blocked", "cdn.aliases.net"]);
  assert.throws(() => d.receive("Bearer fake", []), /refused/);
  assert.throws(() => d.receive(undefined, []), /refused/);
  await d.stop();
  assert.equal(d.current, undefined);
  assert.deepEqual([exporter().enabled, exporter().headers], [false, {}]);
  assert.equal((JSON.parse(configs["Log Exporter"] ?? "") as { maxQueueSize: number }).maxQueueSize, 5);
  assert.throws(() => d.receive(secret, []), /refused/);
});

test("respects an export set up for another use", async () => {
  const d = prepare({ enabled: true, endpoint: "https://elsewhere", headers: {} });
  await assert.rejects(d.start(dns, "Lou"), /elsewhere/);
  await d.stop();
  assert.equal(exporter().enabled, true);
});

test("stops a forgotten export at startup", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const d = prepare({ enabled: true, endpoint: `${PAGE}/api/report`, headers: { Authorization: "Bearer old" } });
  d.watch();
  for (let i = 0; i < 100 && exporter().enabled; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(exporter().enabled, false);
});

test("explains what is missing", async () => {
  await assert.rejects(new Troubleshooting(newEngine(), url, token, undefined).start(dns, "Lou"), /PAGE_URL/);
  const d = prepare();
  await assert.rejects(d.start(dns, "Missing"), /no longer exists/);
  assert.equal(exporter().enabled, false);
  await assert.rejects(new Troubleshooting(engine, url, join(dataDir, "missing"), PAGE).start(dns, "Lou"), /family prepare/);
  installed = [];
  await assert.rejects(d.start(dns, "Lou"), /Install/);
});

test("lifts the filtering of the chosen profile only, then restores it exactly", async () => {
  const d = prepare();
  const before = blocking();
  await d.start(dns, "Lou");
  const temporary = blocking().networkGroupMap["10.0.1.0/24"];
  assert.notEqual(temporary, "Lou");
  assert.equal(blocking().networkGroupMap["0.0.0.0/0"], "Others");
  assert.deepEqual(blocking().groups.find((g) => g.name === temporary)?.blocked, []);
  const view = await engine.read(dns);
  assert.deepEqual([view.lifted, view.profiles.map((p) => p.name)], ["Lou", ["Lou", "Others"]]);

  // Allowing a site during the session changes the real profile, without restoring the filtering.
  await engine.change(dns, view.version, (t) => allowSite(t, { domain: "ads.com", profiles: ["Lou"] }));
  assert.equal(blocking().networkGroupMap["10.0.1.0/24"], temporary);
  await d.stop();
  assert.deepEqual(blocking().networkGroupMap, before.networkGroupMap);
  assert.deepEqual(blocking().groups.map((g) => [g.name, g.allowed]), [["Lou", ["ok.ads.com", "ads.com"]], ["Others", undefined]]);
});

test("restores the filtering after a crash or a missed stop", async (t) => {
  const d = prepare();
  const before = blocking();
  await d.start(dns, "Lou");
  await engine.applySchedules();
  assert.notDeepEqual(blocking(), before);
  await newEngine().applySchedules();
  assert.deepEqual(blocking(), before);

  await d.start(dns, "Lou");
  const later = Date.now() + 5 * 60_000 + 1;
  t.mock.method(Date, "now", () => later);
  await engine.applySchedules();
  assert.deepEqual(blocking(), before);
  await d.stop();
});

test("the Threats list stays active during a lift", () => {
  const config = { networkGroupMap: { "10.0.1.0/24": "Lou" }, groups: [newGroup({ name: "Lou", lists: ["https://a.org/threats", "https://a.org/ads"], filtering: true })] };
  const lifted = lift(config, "Lou", ["https://a.org/threats"]);
  assert.deepEqual(lifted.groups[1]?.["adblockListUrls"], ["https://a.org/threats"]);
  assert.deepEqual(restore(lifted), config);
});
