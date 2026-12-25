import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const GARDEES = 30;

/** Copie datée du réglage précédent. Seules les plus récentes sont gardées. */
export function sauvegarder(dossier: string, contenu: unknown): string {
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const chemin = join(dossier, `reglages-${new Date().toISOString().replaceAll(":", "-")}.json`);
  writeFileSync(chemin, JSON.stringify(contenu, null, 1), { mode: 0o600 });
  const anciennes = readdirSync(dossier).filter((f) => f.startsWith("reglages-")).sort().slice(0, -GARDEES);
  for (const f of anciennes) rmSync(join(dossier, f));
  return chemin;
}
