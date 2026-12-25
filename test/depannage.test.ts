import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { text } from "node:stream/consumers";
import { Depannage } from "../src/depannage.ts";
import { lever, retablir } from "../src/levee.ts";
import { autoriserSite } from "../src/modifications.ts";
import { Moteur } from "../src/moteur.ts";
import { nouveauGroupe, type ConfigurationBlocage } from "../src/profils.ts";
import { Technitium } from "../src/technitium.ts";

const PAGE = "http://page:8080";
const configs: Record<string, string> = {};
let moteur: Moteur;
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
const donnees = mkdtempSync(join(tmpdir(), "famille-"));
const jeton = join(donnees, "jeton");
writeFileSync(jeton, "x");
const dns = new Technitium(url, "x");
const blocage = () => JSON.parse(configs["Advanced Blocking"] ?? "") as ConfigurationBlocage;
const nouveauMoteur = () => new Moteur({ urlTechnitium: url, donnees, cheminJeton: jeton, cheminProfils: join(donnees, "absent"), catalogues: join(import.meta.dirname, "../configuration") });
const envoi = () => (JSON.parse(configs["Log Exporter"] ?? "{}") as { http: { enabled: boolean; endpoint: string; headers: Record<string, string> }; file?: unknown }).http;
const ligne = (clientIp: string, questionName: string, responseType = "Blocked", quand = Date.now(), alias: string[] = []) => ({ MessageTemplate: JSON.stringify({ clientIp, responseType, timestamp: new Date(quand).toISOString(), question: { questionName }, answers: alias.map((recordData) => ({ recordType: "CNAME", recordData })) }) });

function preparer(http: object = { enabled: false, endpoint: "http://localhost:5000/logs", headers: {} }): Depannage {
  installees = ["Advanced Blocking", "Log Exporter"];
  configs["Advanced Blocking"] = JSON.stringify({ networkGroupMap: { "0.0.0.0/0": "Autres", "10.0.1.0/24": "Lou" }, groups: [{ name: "Lou", blocked: ["pub.com", "alias.net"], allowed: ["ok.pub.com"] }, { name: "Autres", blocked: [] }] });
  configs["Log Exporter"] = JSON.stringify({ maxQueueSize: 5, file: { enabled: false }, http });
  moteur = nouveauMoteur();
  return new Depannage(moteur, url, jeton, PAGE);
}

test("ne garde que ce que le profil bloque, puis oublie tout", async () => {
  const d = preparer();
  await d.demarrer(dns, "Lou");
  assert.deepEqual([envoi().enabled, envoi().endpoint], [true, `${PAGE}/api/releve`]);
  const secret = envoi().headers["Authorization"];
  await d.recevoir(secret, [ligne("10.0.1.5", "Pub.com."), ligne("10.0.1.5", "pub.com"), ligne("10.0.1.5", "libre.com", "Recursive"), ligne("10.0.1.5", "ok.pub.com", "Recursive"), ligne("10.0.1.5", "suite.pub.com", "Recursive"),
    ligne("10.0.1.5", "www.site.com", "Cached", undefined, ["cdn.alias.net.", "fin.org."]), ligne("10.0.9.9", "autre.com"), ligne("10.0.1.5", "avant.com", "Blocked", Date.now() - 60_000), { MessageTemplate: "illisible" }, null]);
  assert.deepEqual(d.enCours?.refus.map(({ domaine, nombre, refuse }) => [domaine, nombre, refuse]).sort(), [["pub.com", 2, true], ["suite.pub.com", 1, false], ["www.site.com", 1, false]]);
  const [v] = await moteur.expliquerChaines(dns, [["www.site.com", "cdn.alias.net", "fin.org"]], "Lou");
  assert.deepEqual([v?.etat, v?.alias], ["bloque", "cdn.alias.net"]);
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
  await assert.rejects(new Depannage(nouveauMoteur(), url, jeton, undefined).demarrer(dns, "Lou"), /ADRESSE_PAGE/);
  const d = preparer();
  await assert.rejects(d.demarrer(dns, "Absent"), /n'existe plus/);
  assert.equal(envoi().enabled, false);
  await assert.rejects(new Depannage(moteur, url, join(donnees, "absent"), PAGE).demarrer(dns, "Lou"), /famille preparer/);
  installees = [];
  await assert.rejects(d.demarrer(dns, "Lou"), /Installer/);
});

test("lève le filtrage du seul profil choisi, puis le rétablit à l'identique", async () => {
  const d = preparer();
  const avant = blocage();
  await d.demarrer(dns, "Lou");
  const temporaire = blocage().networkGroupMap["10.0.1.0/24"];
  assert.notEqual(temporaire, "Lou");
  assert.equal(blocage().networkGroupMap["0.0.0.0/0"], "Autres");
  assert.deepEqual(blocage().groups.find((g) => g.name === temporaire)?.blocked, []);
  const vue = await moteur.lire(dns);
  assert.deepEqual([vue.leve, vue.profils.map((p) => p.nom)], ["Lou", ["Lou", "Autres"]]);

  // Autoriser pendant la séance change le vrai profil, sans rétablir le filtrage.
  await moteur.modifier(dns, vue.version, (t) => autoriserSite(t, { domaine: "pub.com", profils: ["Lou"] }));
  assert.equal(blocage().networkGroupMap["10.0.1.0/24"], temporaire);
  await d.arreter();
  assert.deepEqual(blocage().networkGroupMap, avant.networkGroupMap);
  assert.deepEqual(blocage().groups.map((g) => [g.name, g.allowed]), [["Lou", ["ok.pub.com", "pub.com"]], ["Autres", undefined]]);
});

test("rétablit le filtrage après une panne ou un arrêt manqué", async (t) => {
  const d = preparer();
  const avant = blocage();
  await d.demarrer(dns, "Lou");
  await moteur.appliquerHoraires();
  assert.notDeepEqual(blocage(), avant);
  await nouveauMoteur().appliquerHoraires();
  assert.deepEqual(blocage(), avant);

  await d.demarrer(dns, "Lou");
  const plusTard = Date.now() + 5 * 60_000 + 1;
  t.mock.method(Date, "now", () => plusTard);
  await moteur.appliquerHoraires();
  assert.deepEqual(blocage(), avant);
  await d.arreter();
});

test("la liste Menaces reste active pendant la levée", () => {
  const config = { networkGroupMap: { "10.0.1.0/24": "Lou" }, groups: [nouveauGroupe({ nom: "Lou", listes: ["https://a.org/menaces", "https://a.org/pub"], filtrage: true })] };
  const levee = lever(config, "Lou", ["https://a.org/menaces"]);
  assert.deepEqual(levee.groups[1]?.["adblockListUrls"], ["https://a.org/menaces"]);
  assert.deepEqual(retablir(levee), config);
});
