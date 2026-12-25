import { randomBytes } from "node:crypto";
import { ErreurSaisie } from "./erreurs.ts";
import { RefusTechnitium, Technitium } from "./technitium.ts";

const ESSAIS = 4;
const ATTENTE = 5 * 60_000;
const DUREE = 12 * 60 * 60_000;

interface Session {
  dns: Technitium;
  fin: number;
}

/**
 * Le compte est vérifié par Technitium et ses droits s'appliquent. Le jeton Technitium reste ici :
 * le navigateur ne reçoit qu'un identifiant aléatoire, illisible par les scripts.
 */
export class Sessions {
  readonly #url: string;
  readonly #ouvertes = new Map<string, Session>();
  #echecs: number[] = [];

  constructor(urlTechnitium: string) {
    this.#url = urlTechnitium;
  }

  async ouvrir(utilisateur: string, motDePasse: string, code?: string): Promise<string> {
    // Moins d'essais que Technitium n'en tolère : sinon il bloquerait l'adresse du conteneur.
    this.#echecs = this.#echecs.filter((t) => t > Date.now() - ATTENTE);
    if (this.#echecs.length >= ESSAIS) throw new ErreurSaisie("Trop d'essais. Réessayer dans 5 minutes.", 429);
    const essai = Date.now();
    this.#echecs.push(essai);
    const dns = new Technitium(this.#url);
    try {
      await dns.connecter(utilisateur, motDePasse, code);
    } catch (e) {
      const refuse = e instanceof RefusTechnitium && e.statut !== "2fa-required";
      if (!refuse) this.#echecs = this.#echecs.filter((t) => t !== essai);
      if (!(e instanceof RefusTechnitium)) throw e;
      if (!refuse) throw new ErreurSaisie("Saisir le code à 6 chiffres.", 428);
      throw new ErreurSaisie("Nom, mot de passe ou code incorrect.", 401);
    }
    this.#echecs = [];
    for (const [id, s] of this.#ouvertes) if (s.fin < Date.now()) this.#ouvertes.delete(id);
    const id = randomBytes(32).toString("base64url");
    this.#ouvertes.set(id, { dns, fin: Date.now() + DUREE });
    return id;
  }

  trouver(id: string | undefined): Technitium | undefined {
    const s = id === undefined ? undefined : this.#ouvertes.get(id);
    return s && s.fin > Date.now() ? s.dns : undefined;
  }

  async fermer(id: string | undefined): Promise<void> {
    const s = id === undefined ? undefined : this.#ouvertes.get(id);
    if (id !== undefined) this.#ouvertes.delete(id);
    await s?.dns.deconnecter().catch(() => undefined);
  }
}
