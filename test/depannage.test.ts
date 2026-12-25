import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { text } from "node:stream/consumers";
import { Depannage } from "../src/depannage.ts";
import { Technitium } from "../src/technitium.ts";

const PAGE = "http://page:8080";
const configs: Record<string, string> = {};
let installees: string[] = [];
const faux = createServer(async (req, res) => {
  const p = new URLSearchParams(await text(req));
  const nom = p.get("name") ?? "";
  if (req.url === "/api/apps/config/set") configs[nom] = p.get("config") ?? "";
  const response = req.url === "/api/apps/list" ? { apps: installees.map((name) => ({ name })) } : { config: configs[nom] ?? null };
  res.end(JSON.stringify({ status: "ok", response }));
});
await new Promise<void>((r) => faux.listen(0, "127.0.0.1", r));
after(() => faux.close());

const url = `http://127.0.0.1:${(faux.address() as AddressInfo).port}`;
const jeton = join(mkdtempSync(join(tmpdir(), "famille-")), "jeton");
writeFileSync(jeton, "x");
const dns = new Technitium(url, "x");
const envoi = () => (JSON.parse(configs["Log Exporter"] ?? "{}") as { http: { enabled: boolean; endpoint: string; headers: Record<string, string> }; file?: unknown }).http;
const ligne = (clientIp: string, questionName: string, responseType = "Blocked", quand = Date.now()) => ({ MessageTemplate: JSON.stringify({ clientIp, responseType, timestamp: new Date(quand).toISOString(), question: { questionName } }) });

function preparer(http: object = { enabled: false, endpoint: "http://localhost:5000/logs", headers: {} }): Depannage {
  installees = ["Advanced Blocking", "Log Exporter"];
  configs["Advanced Blocking"] = JSON.stringify({ networkGroupMap: { "0.0.0.0/0": "Autres", "10.0.1.0/24": "Lou" }, groups: [{ name: "Lou" }, { name: "Autres" }] });
  configs["Log Exporter"] = JSON.stringify({ maxQueueSize: 5, file: { enabled: false }, http });
  return new Depannage(url, jeton, PAGE);
}

test("ne garde que les refus du profil choisi, puis oublie tout", async () => {
  const d = preparer();
  await d.demarrer(dns, "Lou");
  assert.deepEqual([envoi().enabled, envoi().endpoint], [true, `${PAGE}/api/releve`]);
  const secret = envoi().headers["Authorization"];
  d.recevoir(secret, [ligne("10.0.1.5", "Pub.com."), ligne("10.0.1.5", "pub.com"), ligne("10.0.1.5", "ok.com", "Recursive"), ligne("10.0.9.9", "autre.com"), ligne("10.0.1.5", "avant.com", "Blocked", Date.now() - 60_000), { MessageTemplate: "illisible" }, null]);
  assert.deepEqual(d.enCours?.refus.map(({ domaine, appareil, nombre }) => [domaine, appareil, nombre]), [["pub.com", "10.0.1.5", 2]]);
  assert.throws(() => d.recevoir("Bearer faux", []), /refusée/);
  assert.throws(() => d.recevoir(undefined, []), /refusée/);
  await d.arreter();
  assert.equal(d.enCours, undefined);
  assert.deepEqual([envoi().enabled, envoi().headers], [false, {}]);
  assert.equal((JSON.parse(configs["Log Exporter"] ?? "") as { maxQueueSize: number }).maxQueueSize, 5);
  assert.throws(() => d.recevoir(secret, []), /refusée/);
});

test("respecte un envoi réglé pour un autre usage", async () => {
  const d = preparer({ enabled: true, endpoint: "https://ailleurs", headers: {} });
  await assert.rejects(d.demarrer(dns, "Lou"), /ailleurs/);
  await d.arreter();
  assert.equal(envoi().enabled, true);
});

test("coupe au démarrage un envoi oublié", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const d = preparer({ enabled: true, endpoint: `${PAGE}/api/releve`, headers: { Authorization: "Bearer ancien" } });
  d.surveiller();
  for (let i = 0; i < 100 && envoi().enabled; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(envoi().enabled, false);
});

test("explique ce qui manque", async () => {
  await assert.rejects(new Depannage(url, jeton, undefined).demarrer(dns, "Lou"), /ADRESSE_PAGE/);
  const d = preparer();
  await assert.rejects(d.demarrer(dns, "Absent"), /n'existe plus/);
  installees = [];
  await assert.rejects(d.demarrer(dns, "Lou"), /Installer/);
});
