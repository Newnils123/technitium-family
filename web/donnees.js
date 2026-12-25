// @ts-check
/** @typedef {import("../src/moteur.ts").VueActuelle} Vue */
/** @typedef {Vue["profils"][number]} Profil */
/** @typedef {Vue["applications"][number]} Application */
/** @typedef {Vue["horaires"][number]} Horaire */

import { aviser } from "./outils.js";

export class ErreurServeur extends Error {
  /** @param {string} message @param {number} code */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** @param {string} methode @param {string} chemin @param {unknown} [corps] */
export async function demander(methode, chemin, corps) {
  let reponse;
  try {
    reponse = await fetch(`/api/${chemin}`, {
      method: methode,
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      ...(methode === "GET" ? {} : { body: JSON.stringify(corps ?? {}) }),
    });
  } catch {
    throw new ErreurServeur("Le serveur ne répond pas. Vérifier la connexion au réseau de la maison.", 0);
  }
  const contenu = await reponse.json().catch(() => ({}));
  if (!reponse.ok) throw new ErreurServeur(contenu.erreur ?? `Réponse inattendue (${reponse.status}).`, reponse.status);
  return contenu;
}

/** Garde la dernière vue reçue et envoie les modifications une par une. */
export class Donnees {
  /** @type {Vue | undefined} */
  vue;
  #enAttente = 0;
  /** @type {Promise<unknown>} */
  #file = Promise.resolve();
  /** @type {Map<string, { minuterie: number, changer: (p: Profil) => void }>} */
  #reportes = new Map();

  /** @param {{ dessiner: () => void, sortir: () => void }} suites */
  constructor(suites) {
    this.suites = suites;
  }

  get occupe() {
    return this.#enAttente > 0 || this.#reportes.size > 0;
  }

  async lire() {
    try {
      const vue = await demander("GET", "etat");
      // Une modification partie entre-temps apportera une vue plus récente.
      if (!this.occupe) {
        this.vue = vue;
        this.suites.dessiner();
      }
    } catch (e) {
      this.echec(e);
    }
  }

  /**
   * @param {string} methode @param {string} chemin @param {unknown} valeur @param {string} [succes]
   * @returns {Promise<boolean>}
   */
  modifier(methode, chemin, valeur, succes) {
    this.#enAttente++;
    const tache = this.#file.then(async () => {
      let reussi = false;
      try {
        const corps = { version: this.vue?.version, valeur: typeof valeur === "function" ? valeur() : valeur };
        const vue = await demander(methode, chemin, corps);
        reussi = true;
        this.vue = vue;
        for (const [nom, { changer }] of this.#reportes) this.#surProfil(nom, changer);
        if (succes) aviser(succes);
      } catch (e) {
        this.echec(e);
      }
      this.#enAttente--;
      if (reussi) this.suites.dessiner();
      else if (this.vue) await this.lire();
      return reussi;
    });
    this.#file = tache;
    return tache;
  }

  /**
   * Interrupteurs d'un profil : l'effet se voit tout de suite, l'envoi regroupe les clics rapprochés.
   * @param {string} nom @param {(p: Profil) => void} changer
   */
  regler(nom, changer) {
    const avant = this.#reportes.get(nom);
    if (avant) clearTimeout(avant.minuterie);
    const tout = (/** @type {Profil} */ p) => { avant?.changer(p); changer(p); };
    this.#surProfil(nom, changer);
    this.suites.dessiner();
    const minuterie = window.setTimeout(() => {
      this.#reportes.delete(nom);
      // Rejoué sur la vue la plus récente au moment de l'envoi.
      void this.modifier("PUT", `profils/${encodeURIComponent(nom)}`, () => {
        const p = structuredClone(this.vue?.profils.find((x) => x.nom === nom));
        if (p) tout(p);
        return p;
      }, "Enregistré");
    }, 500);
    this.#reportes.set(nom, { minuterie, changer: tout });
  }

  /** @param {string} nom @param {(p: Profil) => void} changer */
  #surProfil(nom, changer) {
    const p = this.vue?.profils.find((x) => x.nom === nom);
    if (p) changer(p);
  }

  /** Montre l'erreur, ou revient à la connexion si la session a expiré. @param {unknown} e */
  echec(e) {
    if (e instanceof ErreurServeur && e.code === 401) {
      this.vue = undefined;
      this.suites.sortir();
      return;
    }
    aviser(e instanceof Error ? e.message : String(e), true);
  }
}
