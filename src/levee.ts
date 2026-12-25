import { listesDuGroupe } from "./filtrage.ts";
import { nouveauGroupe, type ConfigurationBlocage } from "./profils.ts";

/** Begins the name of the temporary group; the rest is the profile it stands in for. */
const PREFIXE = "Dépannage en direct : ";

/**
 * Sends the devices of a profile to a temporary group that only keeps the given lists.
 * The profile itself is untouched and the group name is enough to undo this, even after a crash.
 */
export function lever(config: ConfigurationBlocage, profil: string, listesGardees: string[]): ConfigurationBlocage {
  const g = config.groups.find((x) => x.name === profil);
  if (!g || g.enableBlocking === false) return config;
  const nom = PREFIXE + profil;
  const listes = listesDuGroupe(g).map((l) => l.url).filter((url) => listesGardees.includes(url));
  return renvoyer({ ...config, groups: [...config.groups, nouveauGroupe({ nom, listes, filtrage: true })] }, (x) => (x === profil ? nom : x));
}

/** The configuration without any temporary group: the one people set up. */
export function retablir(config: ConfigurationBlocage): ConfigurationBlocage {
  const groups = config.groups.filter((g) => !g.name.startsWith(PREFIXE));
  if (groups.length === config.groups.length) return config;
  return renvoyer({ ...config, groups }, (x) => (x.startsWith(PREFIXE) ? x.slice(PREFIXE.length) : x));
}

function renvoyer(config: ConfigurationBlocage, nommer: (profil: string) => string): ConfigurationBlocage {
  const carte = (c: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(c).map(([r, p]) => [r, nommer(p)]));
  const locales = config["localEndPointGroupMap"] as Record<string, string> | undefined;
  return { ...config, networkGroupMap: carte(config.networkGroupMap), ...(locales ? { localEndPointGroupMap: carte(locales) } : {}) };
}
