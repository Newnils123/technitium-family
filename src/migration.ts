import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";

type Raw = Record<string, unknown>;

const CATEGORIES: Record<string, string> = {
  Réseaux: "Social", Vidéo: "Video", Messagerie: "Messaging", Jeux: "Games", IA: "AI", Musique: "Music", Achats: "Shopping", Rencontres: "Dating", "Mes groupes": "My groups",
};

const VARIABLES: Record<string, string> = {
  PAGE_URL: "ADRESSE_PAGE", DNS_NAME: "NOM_DNS", TECHNITIUM_USER: "UTILISATEUR_TECHNITIUM", PROFILES_FILE: "PROFILS", DATA_DIR: "DONNEES",
};

/** Reads an environment variable. Its French name, used up to 0.4, still works. */
export function setting(name: string): string | undefined {
  const old = VARIABLES[name];
  if (process.env[name] !== undefined || !old || process.env[old] === undefined) return process.env[name];
  console.warn(`${old} is now called ${name}.`);
  return process.env[old];
}

/** Up to 0.4, the data files had French names. */
export function renameOldFiles(dataDir: string): void {
  for (const [old, name] of [["famille.json", "state.json"], ["jeton-horaires", "schedules-token"], ["sauvegardes", "backups"]] as const) {
    if (existsSync(join(dataDir, old)) && !existsSync(join(dataDir, name))) renameSync(join(dataDir, old), join(dataDir, name));
  }
}

/** State written by 0.2 to 0.4. */
export function migrateState(old: Raw): Raw {
  return {
    version: 2,
    applications: list(old["applications"]).map((a) => ({ id: a["id"], name: a["nom"], category: CATEGORIES[String(a["categorie"])] ?? a["categorie"], catalog: a["catalogue"], extras: a["ajouts"] })),
    blocked: old["blocages"] ?? {},
    schedules: list(old["horaires"]).map((h) => ({ id: h["id"], ...migrateSchedule(h) })),
    lists: list(old["listes"]).map((l) => ({ name: l["nom"], url: l["url"], format: l["format"] === "domaines" ? "domains" : "adblock" })),
    notes: old["notes"] ?? {},
    applied: old["appliques"] ?? {},
    schedulesImported: old["horairesImportes"] === true,
  };
}

/** Profile file written for 0.1 to 0.4. */
export function migrateProfiles(old: Raw): Raw {
  const application = (name: string): string => name.replace(/^(.+?) - /, (whole, category: string) => (CATEGORIES[category] ? `${CATEGORIES[category]} - ` : whole));
  return {
    lists: old["listes"] ?? {},
    profiles: list(old["profils"]).map((p) => ({ name: p["nom"], networks: p["reseaux"] ?? [], lists: p["listes"] ?? [], filtering: p["filtrage"] })),
    schedules: list(old["horaires"]).map((h) => ({ ...migrateSchedule(h), applications: (h["applications"] as string[]).map(application) })),
  };
}

function migrateSchedule(h: Raw): Raw {
  return { name: h["nom"], active: h["actif"], profiles: h["profils"], applications: h["applications"], days: h["jours"] ?? [], start: h["debut"], end: h["fin"] };
}

function list(v: unknown): Raw[] {
  return Array.isArray(v) ? (v as Raw[]) : [];
}
