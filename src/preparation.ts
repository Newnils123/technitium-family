import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Configuration } from "./configuration.ts";
import { ajouterProfils, ecrireBlocage, lireBlocage } from "./profils.ts";
import { sauvegarder } from "./sauvegardes.ts";
import { Technitium } from "./technitium.ts";

const COMPTE_HORAIRES = "horaires";

export interface Options {
  configuration: Configuration;
  donnees: string;
  cheminJeton: string;
  urlTechnitium: string;
  utilisateur: string;
  motDePasse: string;
}

/** Prépare Technitium. Rejouable : n'ajoute que ce qui manque. */
export async function preparer(o: Options, dire: (message: string) => void = console.log): Promise<void> {
  const dns = new Technitium(o.urlTechnitium);
  await dns.connecter(o.utilisateur, o.motDePasse);
  try {
    await limiterTraces(dns);
    dire("Confidentialité : requêtes non journalisées, statistiques en mémoire seulement.");
    dire(await preparerProfils(dns, o));
    dire(await preparerAccesHoraires(dns, o.cheminJeton));
  } finally {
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
  const actuelle = await lireBlocage(dns);
  const { configuration, ajoutes, conflits } = ajouterProfils(actuelle, o.configuration.profils);
  if (ajoutes.length === 0) return "Profils : tous déjà présents, rien modifié.";
  const copie = sauvegarder(join(o.donnees, "sauvegardes"), { config: actuelle });
  await ecrireBlocage(dns, configuration);
  return [
    `Profils ajoutés : ${ajoutes.join(", ")}. Ancienne configuration : ${copie}`,
    ...conflits.map((c) => `ATTENTION, à corriger dans la page : ${c}`),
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
  return "Horaires : accès limité créé, actif dans la minute.";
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
