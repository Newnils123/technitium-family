import type { Horaire } from "./configuration.ts";

/**
 * Un jour coché est celui où la plage commence. Une fin antérieure ou égale au début tombe donc
 * le lendemain : « lundi 22:30 → 07:00 » couvre la nuit de lundi à mardi, sans trou à minuit.
 */
export function estEnCours(h: Horaire, maintenant: Date): boolean {
  if (!h.actif) return false;
  const debut = minutes(h.debut);
  const fin = minutes(h.fin);
  const instant = maintenant.getHours() * 60 + maintenant.getMinutes();
  const jour = maintenant.getDay();
  const prevu = (j: number): boolean => h.jours.length === 0 || h.jours.includes(j);
  if (fin > debut) return prevu(jour) && instant >= debut && instant < fin;
  return (prevu(jour) && instant >= debut) || (prevu((jour + 6) % 7) && instant < fin);
}

function minutes(heure: string): number {
  const [h = 0, m = 0] = heure.split(":").map(Number);
  return h * 60 + m;
}
