/** Client minimal de l'API HTTP de Technitium DNS Server. */
export class Technitium {
  readonly #url: string;
  #jeton = "";

  constructor(url: string) {
    this.#url = url.replace(/\/+$/, "");
  }

  async connecter(utilisateur: string, motDePasse: string): Promise<void> {
    const r = await this.#envoyer("user/login", { user: utilisateur, pass: motDePasse });
    this.#jeton = String(r["token"]);
  }

  async deconnecter(): Promise<void> {
    if (this.#jeton) await this.#envoyer("user/logout", {});
    this.#jeton = "";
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
      throw new Error(`Technitium a refusé ${chemin} : ${String(corps["errorMessage"] ?? corps["status"])}`);
    }
    return corps;
  }
}
