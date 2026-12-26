/** Refusal by Technitium. `status` is for instance "invalid-token" or "2fa-required". */
export class TechnitiumError extends Error {
  readonly status: string;

  constructor(message: string, status: string) {
    super(message);
    this.status = status;
  }
}

/** Minimal client for the HTTP API of Technitium DNS Server. */
export class Technitium {
  readonly #url: string;
  #token: string;

  constructor(url: string, token = "") {
    this.#url = url.replace(/\/+$/, "");
    this.#token = token;
  }

  async signIn(user: string, password: string, code?: string): Promise<void> {
    const r = await this.#send("user/login", { user, pass: password, ...(code ? { totp: code } : {}) });
    this.#token = String(r["token"]);
  }

  async signOut(): Promise<void> {
    if (this.#token) await this.#send("user/logout", {});
    this.#token = "";
  }

  /** Right to change a section. "Apps" is the one that holds the filtering. */
  async canModify(section: "Apps" | "Zones"): Promise<boolean> {
    const r = await this.#send("user/session/get", {});
    const info = r["info"] as { permissions?: Record<string, { canModify?: boolean }> } | undefined;
    return info?.permissions?.[section]?.canModify === true;
  }

  async call<T>(path: string, parameters: Record<string, string> = {}): Promise<T> {
    return (await this.#send(path, parameters))["response"] as T;
  }

  async #send(path: string, parameters: Record<string, string>): Promise<Record<string, unknown>> {
    // POST body and header: no password or token in an address, hence in any log.
    const response = await fetch(`${this.#url}/api/${path}`, {
      method: "POST",
      headers: this.#token ? { Authorization: `Bearer ${this.#token}` } : {},
      body: new URLSearchParams(parameters),
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await response.json()) as Record<string, unknown>;
    if (body["status"] !== "ok") {
      const status = String(body["status"]);
      throw new TechnitiumError(`Technitium refused ${path}: ${String(body["errorMessage"] ?? status)}`, status);
    }
    return body;
  }
}
