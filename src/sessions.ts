import { randomBytes } from "node:crypto";
import { InputError } from "./errors.ts";
import { Technitium, TechnitiumError } from "./technitium.ts";

const ATTEMPTS = 4;
const WAIT = 5 * 60_000;
const DURATION = 12 * 60 * 60_000;

interface Session {
  dns: Technitium;
  end: number;
}

/**
 * Technitium checks the account and its rights apply. The Technitium token stays here:
 * the browser only gets a random identifier that scripts cannot read.
 */
export class Sessions {
  readonly #url: string;
  readonly #open = new Map<string, Session>();
  #failures: number[] = [];

  constructor(technitiumUrl: string) {
    this.#url = technitiumUrl;
  }

  async open(user: string, password: string, code?: string): Promise<string> {
    // Fewer attempts than Technitium tolerates: otherwise it would block the address of the container.
    this.#failures = this.#failures.filter((t) => t > Date.now() - WAIT);
    if (this.#failures.length >= ATTEMPTS) throw new InputError("Too many attempts. Try again in 5 minutes.", {}, 429);
    const attempt = Date.now();
    this.#failures.push(attempt);
    const dns = new Technitium(this.#url);
    try {
      await dns.signIn(user, password, code);
    } catch (e) {
      const refused = e instanceof TechnitiumError && e.status !== "2fa-required";
      if (!refused) this.#failures = this.#failures.filter((t) => t !== attempt);
      if (!(e instanceof TechnitiumError)) throw e;
      if (!refused) throw new InputError("Enter the 6-digit code.", {}, 428);
      throw new InputError("Wrong name, password or code.", {}, 401);
    }
    this.#failures = [];
    for (const [id, s] of this.#open) if (s.end < Date.now()) this.#open.delete(id);
    const id = randomBytes(32).toString("base64url");
    this.#open.set(id, { dns, end: Date.now() + DURATION });
    return id;
  }

  find(id: string | undefined): Technitium | undefined {
    const s = id === undefined ? undefined : this.#open.get(id);
    return s && s.end > Date.now() ? s.dns : undefined;
  }

  async close(id: string | undefined): Promise<void> {
    const s = id === undefined ? undefined : this.#open.get(id);
    if (id !== undefined) this.#open.delete(id);
    await s?.dns.signOut().catch(() => undefined);
  }
}
