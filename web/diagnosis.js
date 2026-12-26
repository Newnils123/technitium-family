// @ts-check
/** @import { Store, View } from "./store.js" */
/** @typedef {import("../src/diagnosis.ts").Verdict} Verdict */
/** @typedef {import("../src/troubleshooting.ts").Refusal & { verdict?: Verdict }} ExplainedRefusal */
/** @typedef {{ available: boolean, current?: { profile: string, remaining: number, refusals: ExplainedRefusal[] } }} Live */

import { el, icon, notify } from "./dom.js";
import { count, t } from "./language.js";
import { request } from "./store.js";

const POLL = 3_000;

/** Answers "why is this site blocked?", for a typed site or live on the devices of a profile. */
export class DiagnosisPage {
  /** @type {{ domain: string, verdicts: Verdict[] } | undefined} */
  #result;
  /** @type {Live | undefined} */
  #live;
  #end = 0;
  #profile = "";
  #searching = false;
  #timer = 0;

  /** @param {Store} store @param {() => void} draw */
  constructor(store, draw) {
    this.store = store;
    this.draw = draw;
  }

  /** Picks up a session already running, for instance after a reload. */
  open() {
    void this.#poll();
  }

  close() {
    clearTimeout(this.#timer);
  }

  /** @param {View} view */
  content(view) {
    return el(
      "main",
      { class: "profile" },
      el("section", { class: "title" }, el("h1", {}, t("A site does not work?")), el("p", { class: "help" }, t("Find the rule that blocks it, and allow it if needed."))),
      this.#check(),
      el("section", {}, el("h2", {}, t("Troubleshoot live")), this.#live?.current ? this.#session(view, this.#live.current) : this.#start(view)),
    );
  }

  /* ---------- A typed site ---------- */

  #check() {
    const r = this.#result;
    const blocked = r?.verdicts.filter((v) => v.outcome === "blocked") ?? [];
    return el(
      "section",
      {},
      el("h2", {}, t("Check a site")),
      el(
        "form",
        {
          class: "add",
          onsubmit: (/** @type {Event} */ e) => {
            e.preventDefault();
            const input = /** @type {HTMLInputElement} */ (/** @type {HTMLElement} */ (e.currentTarget).querySelector("input"));
            void this.#explain(input.value);
          },
        },
        el("input", { "data-key": "checked-site", "aria-label": t("Site to check"), placeholder: t("example.com or a pasted address"), required: true, spellcheck: "false", autocapitalize: "none" }),
        el("button", { class: "button solid", disabled: this.#searching }, this.#searching ? t("Searching…") : t("Check")),
      ),
      r &&
        el(
          "div",
          { class: "verdicts", role: "status" },
          el(
            "div",
            { class: "title-row" },
            el("h3", {}, r.domain),
            blocked.length > 1 && el("button", { class: "button", onclick: () => this.#allow(r.domain, blocked.map((v) => v.profile)) }, t("Allow for the {n} profiles", { n: blocked.length })),
          ),
          r.verdicts.every((v) => v.outcome !== "blocked" && v.outcome !== "allowed") && el("p", { class: "help" }, t("No profile blocks this site. If it does not work, the block may come from another site it uses: troubleshoot live.")),
          el("ul", { class: "refusals" }, r.verdicts.map((v) => line(v.profile, "", v, v.outcome === "blocked" && this.#button(r.domain, v)))),
        ),
    );
  }

  /** @param {string} typed */
  async #explain(typed) {
    this.#searching = true;
    this.draw();
    try {
      this.#result = await request("POST", "diagnosis", { domain: typed });
    } catch (e) {
      this.store.fail(e);
    }
    this.#searching = false;
    this.draw();
  }

  /* ---------- Live ---------- */

  /** @param {View} view */
  #start(view) {
    if (this.#live && !this.#live.available) return el("p", { class: "empty" }, t("Unavailable: the PAGE_URL variable is not set."));
    const choice = /** @type {HTMLSelectElement} */ (
      el("select", { "aria-label": t("Profile to troubleshoot"), onchange: () => { this.#profile = choice.value; } }, view.profiles.filter((p) => p.networks.length > 0).map((p) => el("option", { value: p.name }, p.name)))
    );
    if (this.#profile) choice.value = this.#profile;
    return el(
      "div",
      { class: "live" },
      el("p", { class: "help" }, t("Lifts the filtering of a profile for 5 minutes and shows everything it would have blocked, redirects included. Only the Threats list stays active. Nothing is recorded: everything is erased at the end.")),
      el(
        "form",
        { class: "add", onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); void this.#send("POST", { profile: choice.value }); } },
        choice,
        el("button", { class: "button solid" }, t("Start session")),
      ),
      el("p", { class: "help" }, t("A device that uses its own DNS (private DNS, VPN, mobile data) does not appear here.")),
    );
  }

  /** @param {View} view @param {NonNullable<Live["current"]>} s */
  #session(view, s) {
    const notes = new Map(view.profiles.flatMap((p) => p.networks.map((n) => [n.address.replace(/\/(32|128)$/, "").replace(/[[\]]/g, ""), n.note])));
    const left = Math.max(0, Math.ceil((this.#end - Date.now()) / 60_000));
    return el(
      "div",
      { class: "live" },
      el(
        "div",
        { class: "title-row" },
        el("p", { class: "note" }, icon("clock"), ` ${t("Filtering lifted for {name}, {time} left", { name: s.profile, time: count(left, "{n} minute", "{n} minutes") })}`),
        el("button", { class: "button", onclick: () => this.#send("DELETE") }, t("Restore filtering")),
      ),
      el("p", { class: "help" }, t("Wait 30 seconds, then open the site or application again on the device and go all the way. The list fills up about every 10 seconds.")),
      s.refusals.length === 0
        ? el("p", { class: "empty", role: "status" }, t("Nothing to report yet."))
        : el(
            "ul",
            { class: "refusals" },
            s.refusals.map((r) => {
              const device = `${notes.get(r.device) || r.device}, ${count(r.count, "{n} time", "{n} times")}`;
              const allowed = r.verdict?.outcome === "allowed";
              const action = !allowed && this.#button(r.domain, r.verdict ?? { profile: s.profile, reasons: [] });
              return line(r.domain, device, r.verdict, action, allowed ? "Allowed" : r.refused ? "Refused" : "Usually blocked");
            }),
          ),
    );
  }

  /** @param {"POST" | "DELETE"} method @param {unknown} [body] */
  async #send(method, body) {
    try {
      this.#receive(await request(method, "troubleshooting", body));
    } catch (e) {
      this.store.fail(e);
    }
  }

  async #poll() {
    try {
      this.#receive(await request("GET", "troubleshooting"));
    } catch (e) {
      this.store.fail(e);
    }
  }

  /** @param {Live} live */
  #receive(live) {
    if (this.#live?.current && !live.current) notify(t("Filtering restored, everything is erased"));
    const changed = Boolean(this.#live?.current) !== Boolean(live.current);
    this.#live = live;
    clearTimeout(this.#timer);
    if (live.current) {
      this.#end = Date.now() + live.current.remaining;
      this.#timer = window.setTimeout(() => void this.#poll(), POLL);
    }
    this.draw();
    // The warning at the top of the page follows the filtering.
    if (changed) void this.store.read();
  }

  /* ---------- Allowing ---------- */

  /** An application or a site added by hand targets a whole domain: allow the whole domain too. @param {string} domain @param {Pick<Verdict, "profile" | "reasons" | "alias">} v */
  #button(domain, v) {
    const rule = !v.alias && v.reasons.find((r) => r.kind !== "list");
    const target = rule ? rule.domain : domain;
    return el(
      "button",
      { class: "button", "data-key": `allow ${v.profile} ${domain}`, "aria-label": t("Allow {domain} for {name}", { domain: target, name: v.profile }), onclick: () => this.#allow(target, [v.profile]) },
      target === domain ? t("Allow") : t("Allow {domain}", { domain: target }),
    );
  }

  /** @param {string} domain @param {string[]} profiles */
  async #allow(domain, profiles) {
    const name = profiles.length === 1 ? (profiles[0] ?? "") : count(profiles.length, "{n} profile", "{n} profiles");
    if (!(await this.store.change("POST", "allowed-sites", { domain, profiles }, t("{domain} allowed for {name}. Try again in 30 seconds.", { domain, name })))) return;
    if (this.#result) await this.#explain(this.#result.domain);
    if (this.#live?.current) await this.#poll();
  }
}

const OUTCOMES = { blocked: "Blocked", allowed: "Allowed", free: "Passes", unfiltered: "Passes" };

/** @param {string} title @param {string} detail @param {Verdict | undefined} v @param {HTMLElement | false} action */
function line(title, detail, v, action, outcome = v ? OUTCOMES[v.outcome] : "Refused") {
  return el(
    "li",
    { class: ["Blocked", "Usually blocked", "Refused"].includes(outcome) ? "blocked" : "" },
    el("div", { class: "refusal-text" }, el("strong", {}, title), detail && el("small", {}, detail)),
    el("div", { class: "refusal-text" }, el("span", {}, t(outcome)), el("small", {}, v ? explain(v) : "")),
    action,
  );
}

/** @param {Verdict} v */
function explain(v) {
  const [first, ...others] = v.reasons;
  const incomplete = v.unreadable.length > 0 ? ` ${t("List unreadable at the moment: {names}.", { names: v.unreadable.map((n) => t(n)).join(", ") })}` : "";
  if (v.outcome === "unfiltered") return t("The filtering of this profile is off.");
  if (!first) return `${t("No rule of this page blocks it.")}${incomplete}`;
  const values = { name: t(first.name), domain: first.domain };
  if (v.outcome === "allowed") return first.kind === "site" ? t("Site always allowed: {domain}.", values) : t("Exception made by the {name} list.", values);
  const texts = {
    site: () => t("Site added by hand: {domain}", values),
    application: () => t("Application {name}", values),
    schedule: () => t("Application {name}, blocked at this time", values),
    list: () => t("{name} list", values),
  };
  const category = first.kind === "list" && first.category && first.category !== first.name ? ` (${t(first.category)})` : "";
  const alias = v.alias ? `${t("Redirected to {alias}.", { alias: v.alias })} ` : "";
  const more = others.length > 0 ? count(others.length, ", and {n} other rule", ", and {n} other rules") : "";
  return `${alias}${texts[first.kind]()}${category}${more}.${incomplete}`;
}
