import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chargerApplications, fusionnerCatalogue } from "./applications.ts";
import { lireConfiguration } from "./configuration.ts";
import { Diagnostic, type Contexte, type Verdict } from "./diagnostic.ts";
import { ErreurSaisie } from "./erreurs.ts";
import { ecrireEtat, lireEtat, type Etat } from "./etat.ts";
import { bloqueesParHoraire, construireVue, memeBlocage, reconcilier, type Vue } from "./filtrage.ts";
import { lever, retablir } from "./levee.ts";
import { chargerListes, chargerModeles, type Liste, type Modele } from "./listes.ts";
import { enregistrerHoraire, type Travail } from "./modifications.ts";
import { ecrireBlocage, lireBlocage, type ConfigurationBlocage } from "./profils.ts";
import { sauvegarder } from "./sauvegardes.ts";
import { Technitium } from "./technitium.ts";

const MINUTE = 60_000;
/** Gardée même quand le filtrage est levé. */
const LISTE_VITALE = "menaces";
const SEMAINE = 7 * 24 * 60 * MINUTE;

export interface ReglagesMoteur {
  urlTechnitium: string;
  donnees: string;
  cheminJeton: string;
  cheminProfils: string;
  /** Dossier des catalogues livrés avec l'image. */
  catalogues: string;
}

/** La vue, et ce qui change tout seul avec l'heure. */
export interface VueActuelle extends Vue {
  /** Applications qu'un horaire bloque à cet instant, par profil. */
  enCours: Record<string, string[]>;
  heure: { jour: number; minutes: number };
  /** Profil dont le filtrage est levé pour un dépannage. */
  leve?: string;
  /** Raison pour laquelle les horaires ne tournent pas, sinon absente. */
  alerte?: string;
}

/** Seul point d'écriture : les demandes de la page et les horaires passent l'un après l'autre. */
export class Moteur {
  readonly #r: ReglagesMoteur;
  readonly #cheminEtat: string;
  readonly #listes: Liste[];
  readonly #modeles: Modele[];
  #file: Promise<unknown> = Promise.resolve();
  readonly #diagnostic = new Diagnostic();
  #levee: { profil: string; fin: number } | undefined;
  #prochainCatalogue = 0;
  #alerte: string | undefined = "Les horaires démarrent.";

  constructor(r: ReglagesMoteur) {
    this.#r = r;
    this.#cheminEtat = join(r.donnees, "famille.json");
    this.#listes = chargerListes(join(r.catalogues, "listes.json"));
    this.#modeles = chargerModeles(join(r.catalogues, "modeles.json"), this.#listes);
    lireEtat(this.#cheminEtat);
  }

  demarrer(): void {
    const tourner = async (): Promise<void> => {
      await this.actualiserCatalogue();
      await this.appliquerHoraires();
      // Juste après le changement de minute, pour qu'une plage commence à l'heure dite.
      setTimeout(() => void tourner(), MINUTE - (Date.now() % MINUTE) + 200);
    };
    void tourner();
  }

  lire(dns: Technitium): Promise<VueActuelle> {
    return this.#aSonTour(async () => this.#vue(retablir(await lireBlocage(dns)), lireEtat(this.#cheminEtat)));
  }

  /** Sort de chaque domaine, pour tous les profils ou ceux demandés. Hors file : lire les listes peut prendre du temps. */
  async expliquer(dns: Technitium, domaines: string[], profils?: string[]): Promise<Verdict[][]> {
    return this.#diagnostic.expliquer(await this.#contexte(dns), domaines, profils);
  }

  /** What a profile normally does with each name and the aliases it leads to. */
  async expliquerChaines(dns: Technitium, chaines: string[][], profil: string): Promise<Verdict[]> {
    return this.#diagnostic.expliquerChaines(await this.#contexte(dns), chaines, profil);
  }

  /** Lifts the filtering of a profile until `fin`. Returns the networks of every profile. */
  lever(dns: Technitium, profil: string, fin: number): Promise<Record<string, string>> {
    return this.#aSonTour(async () => {
      const pose = await lireBlocage(dns);
      const config = retablir(pose);
      if (!config.groups.some((g) => g.name === profil)) throw new ErreurSaisie(`le profil « ${profil} » n'existe plus`, 404);
      this.#levee = { profil, fin };
      await this.#poser(dns, pose, config);
      return config.networkGroupMap;
    });
  }

  retablir(dns: Technitium): Promise<void> {
    return this.#aSonTour(async () => {
      this.#levee = undefined;
      const pose = await lireBlocage(dns);
      await this.#poser(dns, pose, retablir(pose));
    });
  }

  #contexte(dns: Technitium): Promise<Contexte> {
    return this.#aSonTour(async () => ({ config: retablir(await lireBlocage(dns)), etat: lireEtat(this.#cheminEtat), catalogue: this.#listes }));
  }

  modifier(dns: Technitium, version: string, changer: (t: Travail) => void): Promise<VueActuelle> {
    return this.#aSonTour(async () => {
      const pose = await lireBlocage(dns);
      const config = retablir(pose);
      const etat = lireEtat(this.#cheminEtat);
      if (construireVue(config, etat, this.#listes, this.#modeles).version !== version) {
        throw new ErreurSaisie("Les réglages ont changé entre-temps. La page est à jour, recommencer la modification.", 409);
      }
      const t: Travail = { config: structuredClone(config), etat: structuredClone(etat), catalogue: this.#listes, modeles: this.#modeles };
      changer(t);
      sauvegarder(join(this.#r.donnees, "sauvegardes"), { config, etat });
      return this.#vue(...(await this.#enregistrer(dns, pose, etat, t)));
    });
  }

  /** Met Technitium en accord avec l'heure. N'écrit que si quelque chose change. */
  async appliquerHoraires(): Promise<void> {
    let alerte: string | undefined;
    try {
      if (existsSync(this.#r.cheminJeton)) {
        const dns = new Technitium(this.#r.urlTechnitium, readFileSync(this.#r.cheminJeton, "utf8").trim());
        await this.#aSonTour(async () => {
          const pose = await lireBlocage(dns);
          const etat = lireEtat(this.#cheminEtat);
          await this.#enregistrer(dns, pose, etat, { config: retablir(pose), etat });
        });
      } else {
        alerte = "Les horaires sont à l'arrêt : lancer « famille preparer ».";
      }
    } catch (e) {
      alerte = `Les horaires sont à l'arrêt : ${message(e)}`;
    }
    if (alerte && alerte !== this.#alerte) console.error(alerte);
    this.#alerte = alerte;
  }

  /** Au démarrage, puis une fois par semaine. Sans réseau, le catalogue en place reste valable et l'essai reprend une heure plus tard. */
  async actualiserCatalogue(): Promise<void> {
    if (Date.now() < this.#prochainCatalogue) return;
    try {
      const recues = await chargerApplications(join(this.#r.catalogues, "applications.json"));
      await this.#aSonTour(async () => {
        const etat = lireEtat(this.#cheminEtat);
        etat.applications = fusionnerCatalogue(etat.applications, recues);
        if (!etat.horairesImportes) this.#importerHoraires(etat);
        ecrireEtat(this.#cheminEtat, etat);
      });
      this.#prochainCatalogue = Date.now() + SEMAINE;
    } catch (e) {
      console.error(`Catalogue d'applications non mis à jour : ${message(e)}`);
      this.#prochainCatalogue = Date.now() + 60 * MINUTE;
    }
  }

  /** Au tout premier démarrage : reprend les horaires du fichier de profils, « Catégorie - Nom » désignant une application. */
  #importerHoraires(etat: Etat): void {
    etat.horairesImportes = true;
    if (!existsSync(this.#r.cheminProfils)) return;
    const { profils, horaires } = lireConfiguration(this.#r.cheminProfils);
    const ids = new Map(etat.applications.map((a) => [`${a.categorie} - ${a.nom}`, a.id]));
    const config = { networkGroupMap: {}, groups: profils.map((p) => ({ name: p.nom })) };
    for (const h of horaires) {
      const applications = h.applications.flatMap((nom) => ids.get(nom) ?? []);
      try {
        enregistrerHoraire({ config, etat, catalogue: [], modeles: [] }, { ...h, applications });
      } catch (e) {
        console.error(`Horaire « ${h.nom} » non repris : ${message(e)}`);
      }
    }
  }

  /** @param pose configuration en place dans Technitium, levée comprise */
  async #enregistrer(dns: Technitium, pose: ConfigurationBlocage, etatAvant: Etat, t: Pick<Travail, "config" | "etat">): Promise<[ConfigurationBlocage, Etat]> {
    const apres = reconcilier(t.config, t.etat, new Date());
    if (!memeBlocage(pose, this.#avecLevee(apres.config))) {
      // En cas de coupure entre les deux écritures, aucun domaine placé ici ne passe pour un ajout manuel.
      ecrireEtat(this.#cheminEtat, { ...etatAvant, appliques: reunir(etatAvant.appliques, apres.etat.appliques) });
      await this.#poser(dns, pose, apres.config);
    }
    if (JSON.stringify(apres.etat) !== JSON.stringify(lireEtat(this.#cheminEtat))) ecrireEtat(this.#cheminEtat, apres.etat);
    return [apres.config, apres.etat];
  }

  async #poser(dns: Technitium, pose: ConfigurationBlocage, voulue: ConfigurationBlocage): Promise<void> {
    const config = this.#avecLevee(voulue);
    if (!memeBlocage(pose, config)) await ecrireBlocage(dns, config);
  }

  /** Once `fin` has passed, the next write or the next minute restores the filtering by itself. */
  #avecLevee(config: ConfigurationBlocage): ConfigurationBlocage {
    if (!this.#levee || Date.now() >= this.#levee.fin) return config;
    return lever(config, this.#levee.profil, this.#listes.filter((l) => l.cle === LISTE_VITALE).map((l) => l.url));
  }

  #vue(config: ConfigurationBlocage, etat: Etat): VueActuelle {
    const maintenant = new Date();
    const leve = this.#levee && maintenant.getTime() < this.#levee.fin ? this.#levee.profil : undefined;
    return {
      ...construireVue(config, etat, this.#listes, this.#modeles),
      enCours: Object.fromEntries(config.groups.map((g) => [g.name, bloqueesParHoraire(etat, g.name, maintenant)])),
      heure: { jour: maintenant.getDay(), minutes: maintenant.getHours() * 60 + maintenant.getMinutes() },
      ...(leve ? { leve } : {}),
      ...(this.#alerte ? { alerte: this.#alerte } : {}),
    };
  }

  #aSonTour<T>(tache: () => Promise<T>): Promise<T> {
    const resultat = this.#file.then(tache);
    this.#file = resultat.catch(() => undefined);
    return resultat;
  }
}

function reunir(a: Record<string, string[]>, b: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, [...new Set([...(a[k] ?? []), ...(b[k] ?? [])])]]));
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
