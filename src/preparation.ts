import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chargerApplications } from "./applications.ts";
import { Companion, type GroupeDeSites, type HoraireCompanion } from "./companion.ts";
import type { Configuration, Horaire } from "./configuration.ts";
import { ajouterProfils, type ConfigurationBlocage } from "./profils.ts";
import { Technitium } from "./technitium.ts";

const BLOCAGE = "Advanced Blocking";
const COMPTE_HORAIRES = "horaires";

export interface Options {
  configuration: Configuration;
  cheminApplications: string;
  donnees: string;
  cheminJeton: string;
  urlTechnitium: string;
  utilisateur: string;
  motDePasse: string;
  fuseau: string;
}

/** Prépare Technitium et le Companion. Rejouable : n'ajoute que ce qui manque. */
export async function preparer(o: Options, dire: (message: string) => void = console.log): Promise<void> {
  const dns = new Technitium(o.urlTechnitium);
  const companion = new Companion();
  await dns.connecter(o.utilisateur, o.motDePasse);
  try {
    await limiterTraces(dns);
    dire("Confidentialité : requêtes non journalisées, statistiques en mémoire seulement.");
    dire(await preparerProfils(dns, o));
    dire(await preparerAccesHoraires(dns, o.cheminJeton));

    await companion.connecter(o.utilisateur, o.motDePasse);
    dire(await preparerApplications(companion, o.cheminApplications));
    dire(await preparerHoraires(companion, o.configuration.horaires, o.fuseau));
  } finally {
    await companion.deconnecter();
    await dns.deconnecter();
  }
}

/** Aucune trace des sites visités sur le disque. Seules les erreurs du serveur restent, 7 jours. */
async function limiterTraces(dns: Technitium): Promise<void> {
  await dns.appeler("settings/set", {
    logQueries: "false",
    ignoreResolverLogs: "true",
    maxLogFileDays: "7",
    enableInMemoryStats: "true",
    maxStatFileDays: "1",
  });
}

async function preparerProfils(dns: Technitium, o: Options): Promise<string> {
  const { config } = await dns.appeler<{ config: string | null }>("apps/config/get", { name: BLOCAGE });
  if (!config) throw new Error(`l'application « ${BLOCAGE} » n'est pas installée dans Technitium`);
  const { configuration, ajoutes, conflits } = ajouterProfils(JSON.parse(config) as ConfigurationBlocage, o.configuration.profils);
  if (ajoutes.length === 0) return "Profils : tous déjà présents, rien modifié.";

  const dossier = join(o.donnees, "sauvegardes");
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const copie = join(dossier, `blocage-${new Date().toISOString().replaceAll(":", "-")}.json`);
  writeFileSync(copie, config, { mode: 0o600 });
  await dns.appeler("apps/config/set", { name: BLOCAGE, config: JSON.stringify(configuration, null, 2) });
  return [
    `Profils ajoutés : ${ajoutes.join(", ")}. Ancienne configuration : ${copie}`,
    ...conflits.map((c) => `ATTENTION, à corriger sur le port 8080 : ${c}`),
  ].join("\n");
}

/** Crée un compte qui ne peut modifier que les applications DNS, et range son jeton pour les horaires. */
async function preparerAccesHoraires(dns: Technitium, cheminJeton: string): Promise<string> {
  if (existsSync(cheminJeton)) return "Horaires : accès limité déjà en place.";
  const { users } = await dns.appeler<{ users: { username: string }[] }>("admin/users/list");
  if (!users.some((u) => u.username === COMPTE_HORAIRES)) {
    // Mot de passe aléatoire jamais conservé : seul le jeton sert.
    await dns.appeler("admin/users/create", {
      user: COMPTE_HORAIRES,
      displayName: "Horaires (automatique)",
      pass: randomBytes(32).toString("base64url"),
    });
  }
  await dns.appeler("admin/permissions/set", {
    section: "Apps",
    userPermissions: await droitsAvecHoraires(dns),
  });
  const { token } = await dns.appeler<{ token: string }>("admin/sessions/createToken", {
    user: COMPTE_HORAIRES,
    tokenName: "technitium-famille",
  });
  writeFileSync(cheminJeton, token, { mode: 0o600 });
  return "Horaires : accès limité créé. Redémarrer le conteneur pour l'activer.";
}

interface DroitUtilisateur {
  username: string;
  canView: boolean;
  canModify: boolean;
  canDelete: boolean;
}

/** L'API remplace toute la liste : on reprend donc les droits existants. */
async function droitsAvecHoraires(dns: Technitium): Promise<string> {
  const { userPermissions } = await dns.appeler<{ userPermissions: DroitUtilisateur[] }>("admin/permissions/get", { section: "Apps" });
  return [
    ...userPermissions.filter((d) => d.username !== COMPTE_HORAIRES),
    { username: COMPTE_HORAIRES, canView: true, canModify: true, canDelete: false },
  ]
    .map((d) => [d.username, d.canView, d.canModify, d.canDelete].join("|"))
    .join("|");
}

async function preparerApplications(companion: Companion, chemin: string): Promise<string> {
  const presents = await nomsPresents<GroupeDeSites>(companion, "domain-groups");
  const manquantes = (await chargerApplications(chemin)).filter((a) => !presents.has(a.nom.toLowerCase()));
  for (const a of manquantes) {
    const { id } = await companion.appeler<GroupeDeSites>("POST", "domain-groups", {
      name: a.nom,
      description: "Catalogue public AdGuard",
    });
    for (const value of a.domaines) {
      await companion.appeler("POST", `domain-groups/${id}/entries`, { matchType: "exact", value });
    }
  }
  return `Applications : ${manquantes.length} ajoutées, ${presents.size} déjà présentes.`;
}

async function preparerHoraires(companion: Companion, horaires: Horaire[], fuseau: string): Promise<string> {
  const presents = await nomsPresents<HoraireCompanion>(companion, "nodes/dns-schedules/rules");
  const manquants = horaires.filter((h) => !presents.has(h.nom.toLowerCase()));
  for (const h of manquants) await companion.appeler("POST", "nodes/dns-schedules/rules", versCompanion(h, fuseau));
  return `Horaires : ${manquants.length} ajoutés, ${presents.size} déjà présents.`;
}

export function versCompanion(h: Horaire, fuseau: string): Record<string, unknown> {
  return {
    name: h.nom,
    enabled: h.actif,
    targetType: "advanced-blocking",
    advancedBlockingGroupNames: h.profils,
    action: "block",
    domainEntries: [],
    domainGroupNames: h.applications,
    daysOfWeek: h.jours,
    startTime: h.debut,
    endTime: h.fin,
    timezone: fuseau,
    nodeIds: [],
    flushCacheOnChange: false,
    notifyEmails: [],
    notifyDebounceSeconds: 300,
  };
}

async function nomsPresents<T extends { name: string }>(companion: Companion, chemin: string): Promise<Set<string>> {
  return new Set((await companion.appeler<T[]>("GET", chemin)).map((x) => x.name.toLowerCase()));
}
