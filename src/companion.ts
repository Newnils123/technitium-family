export interface GroupeDeSites {
  id: string;
  name: string;
}

export interface HoraireCompanion {
  name: string;
}

/** Client minimal de l'API de Technitium DNS Companion, appelée depuis le conteneur. */
export class Companion {
  readonly #url: string;
  #cookie = "";

  constructor(url = "http://127.0.0.1:3000") {
    this.#url = url;
  }

  async connecter(utilisateur: string, motDePasse: string): Promise<void> {
    await this.appeler("POST", "auth/login", { username: utilisateur, password: motDePasse });
  }

  async deconnecter(): Promise<void> {
    if (this.#cookie) await this.appeler("POST", "auth/logout", {});
    this.#cookie = "";
  }

  async appeler<T>(methode: string, chemin: string, corps?: unknown): Promise<T> {
    const reponse = await fetch(`${this.#url}/api/${chemin}`, {
      method: methode,
      headers: {
        "Content-Type": "application/json",
        // La liaison reste dans le conteneur ; le Companion exige l'indication HTTPS du mandataire.
        "X-Forwarded-Proto": "https",
        ...(this.#cookie ? { Cookie: this.#cookie } : {}),
      },
      ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
      signal: AbortSignal.timeout(60_000),
    });
    const cookie = reponse.headers.getSetCookie()[0]?.split(";")[0];
    if (cookie) this.#cookie = cookie;
    const texte = await reponse.text();
    if (!reponse.ok) throw new Error(`Companion : ${methode} ${chemin} a répondu ${reponse.status} ${texte.slice(0, 300)}`);
    return (texte ? JSON.parse(texte) : undefined) as T;
  }
}
