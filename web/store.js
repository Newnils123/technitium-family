// @ts-check
/** @typedef {import("../src/engine.ts").CurrentView} View */
/** @typedef {View["profiles"][number]} Profile */
/** @typedef {View["applications"][number]} Application */
/** @typedef {View["schedules"][number]} Schedule */

import { notify } from "./dom.js";
import { t } from "./language.js";

export class ServerError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** @param {string} method @param {string} path @param {unknown} [body] */
export async function request(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      // The first use of SafeSearch adds about 200 zones to Technitium.
      signal: AbortSignal.timeout(90_000),
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ServerError(t("The server does not answer. Check the connection to the home network."), 0);
  }
  const content = await response.json().catch(() => ({}));
  if (!response.ok) throw new ServerError(content.error ? t(content.error.template, content.error.values) : t("Unexpected answer ({status}).", { status: response.status }), response.status);
  return content;
}

/** Keeps the last view received and sends changes one by one. */
export class Store {
  /** @type {View | undefined} */
  view;
  #waiting = 0;
  /** @type {Promise<unknown>} */
  #queue = Promise.resolve();
  /** @type {Map<string, { timer: number, edit: (p: Profile) => void }>} */
  #delayed = new Map();

  /** @param {{ draw: () => void, leave: () => void }} then */
  constructor(then) {
    this.then = then;
  }

  get busy() {
    return this.#waiting > 0 || this.#delayed.size > 0;
  }

  async read() {
    try {
      const view = await request("GET", "state");
      // A change sent in the meantime will bring a more recent view.
      if (!this.busy) {
        this.view = view;
        this.then.draw();
      }
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * @param {string} method @param {string} path @param {unknown} value @param {string} [success]
   * @returns {Promise<boolean>}
   */
  change(method, path, value, success) {
    this.#waiting++;
    const task = this.#queue.then(async () => {
      let done = false;
      try {
        const body = { version: this.view?.version, value: typeof value === "function" ? value() : value };
        const view = await request(method, path, body);
        done = true;
        this.view = view;
        for (const [name, { edit }] of this.#delayed) this.#onProfile(name, edit);
        if (success) notify(success);
      } catch (e) {
        this.fail(e);
      }
      this.#waiting--;
      if (done) this.then.draw();
      else if (this.view) await this.read();
      return done;
    });
    this.#queue = task;
    return task;
  }

  /**
   * Switches of a profile: the effect shows at once, and nearby clicks are sent together.
   * @param {string} name @param {(p: Profile) => void} edit @param {string} [success]
   */
  adjust(name, edit, success = t("Saved")) {
    const before = this.#delayed.get(name);
    if (before) clearTimeout(before.timer);
    const all = (/** @type {Profile} */ p) => { before?.edit(p); edit(p); };
    this.#onProfile(name, edit);
    this.then.draw();
    const timer = window.setTimeout(() => {
      this.#delayed.delete(name);
      // Replayed on the most recent view when it is sent.
      void this.change("PUT", `profiles/${encodeURIComponent(name)}`, () => {
        const p = structuredClone(this.view?.profiles.find((x) => x.name === name));
        if (p) all(p);
        return p;
      }, success);
    }, 500);
    this.#delayed.set(name, { timer, edit: all });
  }

  /** @param {string} name @param {(p: Profile) => void} edit */
  #onProfile(name, edit) {
    const p = this.view?.profiles.find((x) => x.name === name);
    if (p) edit(p);
  }

  /** Shows the error, or goes back to sign-in if the session has expired. @param {unknown} e */
  fail(e) {
    if (e instanceof ServerError && e.status === 401) {
      this.view = undefined;
      this.then.leave();
      return;
    }
    notify(e instanceof Error ? e.message : String(e), true);
  }
}
