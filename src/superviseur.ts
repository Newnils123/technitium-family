import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

export interface Reglages {
  urlTechnitium: string;
  nom: string;
  donnees: string;
  cheminJeton: string;
}

/** Variables du Companion. Le stockage des requêtes est toujours coupé. */
export function environnementCompanion(r: Reglages, jetonPresent: boolean): Record<string, string> {
  return {
    NODE_ENV: "production",
    PORT: "3000",
    TECHNITIUM_NODES: "dns",
    TECHNITIUM_DNS_NAME: r.nom,
    TECHNITIUM_DNS_BASE_URL: r.urlTechnitium,
    COMPANION_DB_PATH: `${r.donnees}/companion.sqlite`,
    DNS_FILTERING_SNAPSHOT_DIR: `${r.donnees}/dns-filtering-snapshots`,
    CACHE_DIR: `${r.donnees}/cache`,
    QUERY_LOG_SQLITE_ENABLED: "false",
    // Le chiffrement HTTPS est assuré par le mandataire placé devant le conteneur.
    TRUST_PROXY: "true",
    TRUST_PROXY_HOPS: "1",
    ...(jetonPresent ? { TECHNITIUM_SCHEDULE_TOKEN_FILE: r.cheminJeton } : {}),
  };
}

/** Lance les deux interfaces. Si l'une s'arrête, tout s'arrête et Docker redémarre le conteneur. */
export function demarrer(r: Reglages): void {
  const jetonPresent = existsSync(r.cheminJeton);
  if (!jetonPresent) console.warn("Horaires inactifs : lancer « famille preparer », puis redémarrer le conteneur.");

  const enfants = new Map<string, ChildProcess>([
    ["profils", spawn("/bin/sh", ["/usr/share/technitium-console/entrypoint.sh"], options({ TECHNITIUM_URL: r.urlTechnitium }))],
    ["applications", spawn("node", ["apps/backend/dist/main"], options(environnementCompanion(r, jetonPresent), "/app"))],
  ]);

  let code = 0;
  let arret = false;
  const arreter = (signal: NodeJS.Signals): void => {
    arret = true;
    for (const enfant of enfants.values()) enfant.kill(signal);
  };
  for (const [nom, enfant] of enfants) {
    enfant.on("error", (e) => console.error(`Interface « ${nom} » : ${e.message}`));
    enfant.on("close", (sortie) => {
      enfants.delete(nom);
      if (!arret) {
        console.error(`L'interface « ${nom} » s'est arrêtée (code ${sortie ?? "inconnu"}).`);
        code = 1;
        arreter("SIGTERM");
      }
      if (enfants.size === 0) process.exit(code);
    });
  }
  process.on("SIGTERM", () => arreter("SIGTERM"));
  process.on("SIGINT", () => arreter("SIGINT"));
}

function options(variables: Record<string, string>, cwd?: string) {
  return { stdio: "inherit" as const, env: { ...process.env, ...variables }, ...(cwd ? { cwd } : {}) };
}
