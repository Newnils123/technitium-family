/** Refus de Technitium. `statut` vaut par exemple « invalid-token » ou « 2fa-required ». */
export class RefusTechnitium extends Error {
  readonly statut: string;

  constructor(message: string, statut: string) {
    super(message);
    this.statut = statut;
  }
}

/** Client minimal de l'API HTTP de Technitium DNS Server. */
export class Technitium {
  readonly #url: string;
  #jeton: string;

  constructor(url: string, jeton = "") {
    this.#url = url.replace(/\/+$/, "");
    this.#jeton = jeton;
  }

  async connecter(utilisateur: string, motDePasse: string, code?: string): Promise<void> {
    const r = await this.#envoyer("user/login", { user: utilisateur, pass: motDePasse, ...(code ? { totp: code } : {}) });
    this.#jeton = String(r["token"]);
  }

  async deconnecter(): Promise<void> {
    if (this.#jeton) await this.#envoyer("user/logout", {});
    this.#jeton = "";
  }

  /** Droit de modifier les applications DNS, donc le filtrage. */
  async peutModifier(): Promise<boolean> {
    const r = await this.#envoyer("user/session/get", {});
    const info = r["info"] as { permissions?: { Apps?: { canModify?: boolean } } } | undefined;
    return info?.permissions?.Apps?.canModify === true;
  }

  async appeler<T>(chemin: string, parametres: Record<string, string> = {}): Promise<T> {
    return (await this.#envoyer(chemin, parametres))["response"] as T;
  }

  async #envoyer(chemin: string, parametres: Record<string, string>): Promise<Record<string, unknown>> {
    // Corps POST et en-tête : ni mot de passe ni jeton dans une adresse, donc dans aucun journal.
    const reponse = await fetch(`${this.#url}/api/${chemin}`, {
      method: "POST",
      headers: this.#jeton ? { Authorization: `Bearer ${this.#jeton}` } : {},
      body: new URLSearchParams(parametres),
      signal: AbortSignal.timeout(60_000),
    });
    const corps = (await reponse.json()) as Record<string, unknown>;
    if (corps["status"] !== "ok") {
      const statut = String(corps["status"]);
      throw new RefusTechnitium(`Technitium a refusé ${chemin} : ${String(corps["errorMessage"] ?? statut)}`, statut);
    }
    return corps;
  }
}
