// @ts-check
/** @import { View, Profile, Application, Schedule } from "./store.js" */

import { DiagnosisPage } from "./diagnosis.js";
import { applicationDialog, confirm, listDialog, newProfileDialog, renameDialog, scheduleDialog, templateDialog } from "./dialogs.js";
import { el, icon, notify, redraw } from "./dom.js";
import { chooseLanguage, count, t } from "./language.js";
import { request, ServerError, Store } from "./store.js";
import { band, when } from "./time.js";

const root = /** @type {HTMLElement} */ (document.getElementById("root"));
const DEFAULT_NETWORKS = ["0.0.0.0/0", "[::]/0"];
const REST = 10 * 60_000;
/** Mark of the diagnosis page in the address. */
const DIAGNOSIS = "/diagnosis";

let dnsName = "DNS";
let chosen = decodeURIComponent(location.hash.slice(1));
let query = "";
let lastAction = Date.now();

const store = new Store({ draw, leave: showSignIn });
const diagnosis = new DiagnosisPage(store, draw);

/* ---------- Sign-in ---------- */

function showSignIn() {
  diagnosis.close();
  document.querySelectorAll("dialog").forEach((d) => d.close());
  const user = /** @type {HTMLInputElement} */ (el("input", { id: "user", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false" }));
  const password = /** @type {HTMLInputElement} */ (el("input", { id: "password", type: "password", autocomplete: "current-password", required: true }));
  const code = /** @type {HTMLInputElement} */ (el("input", { id: "code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6 }));
  const codeField = el("div", { class: "field", hidden: true }, el("label", { for: "code" }, t("6-digit code")), code);
  const error = el("p", { class: "field-error", role: "alert" });
  const button = /** @type {HTMLButtonElement} */ (el("button", { class: "button solid", type: "submit" }, t("Sign in")));
  const enter = async (/** @type {Event} */ e) => {
    e.preventDefault();
    button.disabled = true;
    error.textContent = "";
    try {
      await request("POST", "sign-in", { user: user.value, password: password.value, code: code.value });
      await store.read();
      if (chosen === DIAGNOSIS) diagnosis.open();
    } catch (x) {
      error.textContent = x instanceof Error ? x.message : String(x);
      if (x instanceof ServerError && x.status === 428) {
        codeField.hidden = false;
        code.focus();
      }
    }
    button.disabled = false;
  };
  root.replaceChildren(
    el(
      "main",
      { class: "sign-in" },
      el("h1", {}, dnsName),
      el("p", { class: "help" }, t("Sign in with your Technitium account.")),
      el(
        "form",
        { onsubmit: enter },
        el("div", { class: "field" }, el("label", { for: "user" }, t("Name")), user),
        el("div", { class: "field" }, el("label", { for: "password" }, t("Password")), password),
        codeField,
        error,
        button,
      ),
    ),
  );
  user.focus();
}

async function signOut() {
  await request("POST", "sign-out").catch(() => undefined);
  store.view = undefined;
  showSignIn();
}

/* ---------- Page ---------- */

function draw() {
  const { view } = store;
  if (!view) return;
  const profile = view.profiles.find((p) => p.name === chosen) ?? view.profiles[0];
  if (profile && chosen !== DIAGNOSIS) chosen = profile.name;
  redraw(
    root,
    el(
      "header",
      { class: "header" },
      el("p", { class: "dns-name" }, dnsName),
      el("p", { class: "time" }, t("Server time: {time}", { time: clock(view.time.minutes) })),
      el("button", { class: "button quiet", onclick: signOut }, t("Sign out")),
    ),
    ...(view.lifted ? [el("p", { class: "alert", role: "status" }, t("Troubleshooting in progress: the filtering of {name} is lifted.", { name: view.lifted }))] : []),
    ...(view.alert ? [el("p", { class: "alert", role: "alert" }, t(view.alert.template, view.alert.values))] : []),
    el("div", { class: "layout" }, navigation(view), chosen === DIAGNOSIS ? diagnosis.content(view) : profilePanel(view, profile)),
  );
}

/** @param {View} view @param {Profile | undefined} p */
function profilePanel(view, p) {
  if (!p) return el("main", { class: "profile" }, el("section", {}, el("p", {}, t("No profile. Create one to start filtering."))));
  return el("main", { class: "profile" }, title(view, p), devices(p), schedules(view, p), applications(view, p), lists(view, p), sites(p));
}

/** @param {number} minutes */
function clock(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** @param {string} name */
function choose(name) {
  if (chosen === DIAGNOSIS) diagnosis.close();
  chosen = name;
  query = "";
  history.replaceState(null, "", `#${encodeURIComponent(name)}`);
  // The search and the text being typed were about the other profile.
  root.querySelectorAll("main input").forEach((i) => (/** @type {HTMLInputElement} */ (i).value = ""));
  draw();
  scrollTo({ top: 0 });
  if (name === DIAGNOSIS) diagnosis.open();
}

/** @param {View} view */
function navigation(view) {
  return el(
    "nav",
    { class: "profiles", "aria-label": t("Profiles") },
    el(
      "button",
      { "data-key": "diagnosis", class: "tab callout", "aria-current": chosen === DIAGNOSIS && "page", onclick: () => choose(DIAGNOSIS) },
      el("span", { class: "tab-name" }, t("A site does not work?")),
      el("span", { class: "tab-summary" }, t("Find what blocks it")),
    ),
    el(
      "ul",
      {},
      view.profiles.map((p) => {
        const n = new Set([...p.applications, ...(view.running[p.name] ?? [])]).size;
        const summary = !p.filtering ? t("Nothing is filtered") : n > 0 ? count(n, "{n} application blocked", "{n} applications blocked") : t("No application blocked");
        return el(
          "li",
          {},
          el(
            "button",
            { "data-key": `profile ${p.name}`, class: p.filtering ? "tab" : "tab inactive", "aria-current": p.name === chosen && "page", onclick: () => choose(p.name) },
            el("span", { class: "tab-name" }, p.name),
            el("span", { class: "tab-summary" }, summary),
          ),
        );
      }),
    ),
    el("button", { class: "button", onclick: () => newProfileDialog(store, choose) }, icon("plus"), t("New profile")),
  );
}

/** The template that matches the profile exactly. @param {View} view @param {Profile} p */
function currentTemplate(view, p) {
  const same = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((x) => b.includes(x));
  return view.templates.find((x) => same(x.lists, p.lists) && same(view.applications.filter((a) => x.categories.includes(a.category)).map((a) => a.id), p.applications));
}

/** @param {View} view @param {Profile} p */
function title(view, p) {
  const { name } = p;
  const template = currentTemplate(view, p);
  const remove = () =>
    confirm(t("Delete “{name}”?", { name }), t("Its devices will move to the profile of unknown devices. Its schedules will be deleted if they concern no one else."), t("Delete profile"), () =>
      store.change("DELETE", `profiles/${encodeURIComponent(name)}`, null, t("Profile deleted")),
    );
  return el(
    "section",
    { class: "title" },
    el(
      "div",
      { class: "title-row" },
      el("h1", {}, name),
      el("button", { class: "button", onclick: () => renameDialog(store, p, choose) }, t("Rename")),
      !p.isDefault && el("button", { class: "button quiet red", onclick: remove }, t("Delete")),
    ),
    el(
      "div",
      { class: "switches" },
      toggle(`filtering ${name}`, t("Filtering"), p.filtering ? t("The rules below apply.") : t("Off: everything passes, dangerous sites included."), p.filtering, (on) =>
        store.adjust(name, (x) => { x.filtering = on; }),
      ),
      toggle(
        `safe-search ${name}`, "SafeSearch", p.filtering ? t("Hides adult results on Google, Bing, DuckDuckGo and others.") : t("Has no effect while filtering is off."), p.safeSearch,
        (on) => store.adjust(name, (x) => { x.safeSearch = on; }, t("Saved. Devices follow within 5 minutes, after reopening the browser.")),
        !p.filtering,
      ),
    ),
    el(
      "p",
      { class: "current-template" },
      el("span", {}, template ? t("Template: {name}", { name: t(template.name) }) : t("Custom settings")),
      el("button", { class: "button", onclick: () => templateDialog(store, p, template?.key) }, template ? t("Change template") : t("Start from a template")),
    ),
  );
}

/** @param {string} key @param {string} name @param {string} help @param {boolean} on @param {(on: boolean) => void} change @param {boolean} [disabled] */
function toggle(key, name, help, on, change, disabled = false) {
  return el(
    "label",
    { class: "switch" },
    el("input", { type: "checkbox", role: "switch", "data-key": key, checked: on, disabled, onchange: (/** @type {Event} */ e) => change(/** @type {HTMLInputElement} */ (e.target).checked) }),
    el("span", { class: "lever", "aria-hidden": "true" }),
    el("span", { class: "switch-text" }, el("span", {}, name), help && el("small", {}, help)),
  );
}

/** @param {Profile} p */
function devices(p) {
  const path = `profiles/${encodeURIComponent(p.name)}`;
  const add = async (/** @type {Event} */ e) => {
    e.preventDefault();
    const [address, note] = inputs(e);
    if (!address) return;
    const network = { address: address.value, note: note?.value ?? "" };
    const body = () => ({ ...current(p.name), networks: [...(current(p.name)?.networks ?? []), network] });
    if (await store.change("PUT", path, body, t("Device added"))) clearAndFocus(["address", "note"]);
  };
  const remove = (/** @type {string} */ address) => {
    const body = () => ({ ...current(p.name), networks: current(p.name)?.networks.filter((n) => n.address !== address) });
    void store.change("PUT", path, body, t("Device removed"));
  };
  const makeDefault = () =>
    confirm(t("Change the profile of unknown devices?"), t("Any device without a profile will follow “{name}”.", { name: p.name }), t("Change"), () =>
      store.change("PUT", `default-profile/${encodeURIComponent(p.name)}`, null, t("Profile of unknown devices changed")), false,
    );
  return el(
    "section",
    {},
    el("h2", {}, t("Devices")),
    el("p", { class: "help" }, t("A range covers a whole network (10.0.20.0/24), a single address one device. The most precise one wins.")),
    p.networks.length === 0 && el("p", { class: "empty" }, t("No device uses this profile yet.")),
    el(
      "ul",
      { class: "tags" },
      p.networks.map((n) => {
        const unknown = DEFAULT_NETWORKS.includes(n.address);
        const name = n.note || (unknown ? t("Unknown devices") : n.address);
        return el(
          "li",
          { class: "tag" },
          el("span", {}, el("strong", {}, name), name !== n.address && el("small", {}, n.address)),
          !unknown && el("button", { class: "cross", "aria-label": t("Remove {name}", { name }), onclick: () => remove(n.address) }, icon("close")),
        );
      }),
    ),
    el(
      "form",
      { class: "add", onsubmit: add },
      el("input", { "data-key": "address", "aria-label": t("Address or range"), placeholder: "10.0.20.15", required: true, spellcheck: "false" }),
      el("input", { "data-key": "note", "aria-label": t("Device name"), placeholder: t("Name, for example Tablet"), maxlength: 60 }),
      el("button", { class: "button" }, icon("plus"), t("Add")),
    ),
    !p.isDefault && el("button", { class: "link", onclick: makeDefault }, t("Use this profile for unknown devices")),
  );
}

/** @param {View} view @param {Profile} p */
function applications(view, p) {
  const categories = Map.groupBy(view.applications, (a) => a.category);
  const body = el("div", { class: "board" });
  const fill = () => {
    const word = simplify(query);
    const blocks = [...categories].flatMap(([category, all]) => {
      const visible = all.filter((a) => simplify(`${a.name} ${t(category)}`).includes(word));
      if (visible.length === 0) return [];
      const allBlocked = all.every((a) => p.applications.includes(a.id));
      const ids = all.map((a) => a.id);
      const flip = () => store.adjust(p.name, (x) => { x.applications = [...x.applications.filter((i) => !ids.includes(i)), ...(allBlocked ? [] : ids)]; });
      return [
        el(
          "div",
          { class: "row" },
          el("div", { class: "row-title" }, el("h3", {}, t(category)), el("button", { class: "link", "data-key": `all ${category}`, onclick: flip }, allBlocked ? t("Allow all") : t("Block all"))),
          el("ul", { class: "breakers" }, visible.map((a) => breaker(view, p, a))),
        ),
      ];
    });
    redraw(body, ...(blocks.length > 0 ? blocks : [el("p", { class: "empty" }, t("No application with this name. A group of sites can replace it."))]));
  };
  fill();
  return el(
    "section",
    {},
    el(
      "div",
      { class: "title-row" },
      el("h2", {}, t("Applications")),
      el("input", {
        type: "search", "data-key": "search", "aria-label": t("Search for an application"), placeholder: t("Search"), value: query,
        oninput: (/** @type {Event} */ e) => { query = /** @type {HTMLInputElement} */ (e.target).value; fill(); },
      }),
      el("button", { class: "button", onclick: () => applicationDialog(store, undefined, p.name) }, icon("plus"), t("New group of sites")),
    ),
    el(
      "p",
      { class: "help legend" },
      t("One click blocks or allows at all times."),
      el("span", { class: "key blocked" }, icon("blocked"), t("Blocked")),
      el("span", { class: "key scheduled" }, icon("clock"), t("Blocked by a schedule")),
    ),
    body,
  );
}

/** @param {string} text */
function simplify(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** @param {View} view @param {Profile} p @param {Application} a */
function breaker(view, p, a) {
  const blocked = p.applications.includes(a.id);
  const now = !blocked && (view.running[p.name]?.includes(a.id) ?? false);
  const planned = !blocked && view.schedules.some((s) => s.active && s.profiles.includes(p.name) && s.applications.includes(a.id));
  const status = blocked ? t("Blocked") : now ? t("Blocked right now by a schedule") : planned ? t("Blocked by a schedule") : t("Allowed");
  return el(
    "li",
    { class: `breaker ${blocked ? "blocked" : planned ? "scheduled" : ""} ${now ? "now" : ""}` },
    el(
      "button",
      {
        class: "breaker-body",
        "data-key": `app ${a.id}`,
        "aria-pressed": String(blocked),
        title: `${a.name}: ${status}`,
        onclick: () => store.adjust(p.name, (x) => { x.applications = [...x.applications.filter((i) => i !== a.id), ...(blocked ? [] : [a.id])]; }),
      },
      blocked ? icon("blocked") : planned ? icon("clock") : el("span", { class: "light", "aria-hidden": "true" }),
      el("span", {}, a.name),
      planned && el("span", { class: "hidden-text" }, `, ${status}`),
    ),
    el("button", { class: "settings", "data-key": `settings ${a.id}`, "aria-label": t("Set up {name}", { name: a.name }), title: t("Sites and profiles of {name}", { name: a.name }), onclick: () => applicationDialog(store, a, p.name) }, icon("settings")),
  );
}

/** @param {View} view @param {Profile} p */
function schedules(view, p) {
  const own = view.schedules.filter((s) => s.profiles.includes(p.name));
  const others = view.schedules.filter((s) => !s.profiles.includes(p.name));
  return el(
    "section",
    {},
    el("div", { class: "title-row" }, el("h2", {}, t("Schedules")), el("button", { class: "button", onclick: () => scheduleDialog(store, undefined, p.name) }, icon("plus"), t("New schedule"))),
    own.length === 0 && el("p", { class: "empty" }, t("No schedule. Create one to block applications in the evening or during homework.")),
    own.map((s) => scheduleRow(view, s)),
    others.length > 0 && el("p", { class: "help" }, `${t("For other profiles:")} `, others.flatMap((s, i) => [i > 0 ? ", " : "", el("button", { class: "link", onclick: () => scheduleDialog(store, s, p.name) }, s.name)])),
  );
}

/** @param {View} view @param {Schedule} s */
function scheduleRow(view, s) {
  const names = s.applications.flatMap((id) => view.applications.find((a) => a.id === id)?.name ?? []);
  const more = names.length > 6 ? count(names.length - 6, " and {n} other", " and {n} others") : "";
  const { id, ...rest } = s;
  return el(
    "article",
    { class: s.active ? "schedule-row" : "schedule-row paused" },
    el(
      "div",
      { class: "schedule-text" },
      el("h3", {}, s.name),
      el("p", {}, when(s)),
      el("p", { class: "help" }, t("{applications}. For {profiles}.", { applications: names.slice(0, 6).join(", ") + more, profiles: s.profiles.join(", ") })),
    ),
    band(s, view.time),
    el(
      "div",
      { class: "schedule-actions" },
      toggle(`schedule ${id}`, s.active ? t("Active") : t("Paused"), "", s.active, (active) => void store.change("PUT", `schedules/${id}`, { ...rest, active }, active ? t("Schedule turned on") : t("Schedule paused"))),
      el("button", { class: "button", onclick: () => scheduleDialog(store, s, chosen) }, t("Edit")),
    ),
  );
}

/** @param {View} view @param {Profile} p */
function lists(view, p) {
  return el(
    "section",
    {},
    el("div", { class: "title-row" }, el("h2", {}, t("Block lists")), el("button", { class: "button", onclick: () => listDialog(store) }, icon("plus"), t("Add a list"))),
    el("p", { class: "help" }, t("Public lists, updated every day by Technitium.")),
    [...Map.groupBy(view.lists, (l) => l.category ?? "Other lists")].map(([category, own]) =>
      el("div", { class: "row" }, el("h3", { class: "row-title" }, t(category)), el("div", { class: "lists" }, own.map((l) => listRow(p, l)))),
    ),
  );
}

/** @param {Profile} p @param {View["lists"][number]} l */
function listRow(p, l) {
  const name = l.custom ? l.name : t(l.name);
  const remove = () => confirm(t("Delete the “{name}” list?", { name }), t("It will be removed from every profile."), t("Delete list"), () => store.change("DELETE", "lists", { url: l.url }, t("List deleted")));
  return el(
    "div",
    { class: "list" },
    toggle(`list ${l.url}`, name, l.description ? t(l.description) : new URL(l.url).hostname, p.lists.includes(l.url), (on) =>
      store.adjust(p.name, (x) => { x.lists = [...x.lists.filter((u) => u !== l.url), ...(on ? [l.url] : [])]; }),
    ),
    l.custom && el("button", { class: "cross", "aria-label": t("Delete the “{name}” list?", { name }), onclick: remove }, icon("close")),
  );
}

/** @param {Profile} p */
function sites(p) {
  return el(
    "section",
    {},
    el("h2", {}, t("Sites")),
    el("p", { class: "help" }, t("Each site includes its subdomains. A site that is always allowed comes before everything else.")),
    el("div", { class: "two" }, siteColumn(p, "blocked", t("Always blocked")), siteColumn(p, "allowed", t("Always allowed"))),
  );
}

/** @param {Profile} p @param {"blocked" | "allowed"} kind @param {string} name */
function siteColumn(p, kind, name) {
  const add = async (/** @type {Event} */ e) => {
    e.preventDefault();
    const [input] = inputs(e);
    if (!input) return;
    const added = input.value.split(/[\s,;]+/).filter(Boolean);
    const body = () => ({ ...current(p.name), [kind]: [...(current(p.name)?.[kind] ?? []), ...added] });
    if (await store.change("PUT", `profiles/${encodeURIComponent(p.name)}`, body, t("Saved"))) clearAndFocus([kind]);
  };
  return el(
    "div",
    { class: `sites ${kind}` },
    el("h3", {}, name),
    el(
      "ul",
      {},
      p[kind].map((d) =>
        el("li", {}, el("span", {}, d), el("button", { class: "cross", "aria-label": t("Remove {name}", { name: d }), onclick: () => store.adjust(p.name, (x) => { x[kind] = x[kind].filter((y) => y !== d); }) }, icon("close"))),
      ),
    ),
    p[kind].length === 0 && el("p", { class: "empty" }, t("No site.")),
    el(
      "form",
      { class: "add", onsubmit: add },
      el("input", { "data-key": kind, "aria-label": t("Site to add: {name}", { name }), placeholder: "example.com", required: true, spellcheck: "false", autocapitalize: "none" }),
      el("button", { class: "button" }, icon("plus"), t("Add")),
    ),
  );
}

/** @param {string} name */
function current(name) {
  return store.view?.profiles.find((p) => p.name === name);
}

/** @param {Event} e @returns {HTMLInputElement[]} */
function inputs(e) {
  return [.../** @type {HTMLFormElement} */ (e.currentTarget ?? e.target).querySelectorAll("input")];
}

/** @param {string[]} keys */
function clearAndFocus(keys) {
  for (const key of keys) /** @type {HTMLInputElement} */ (root.querySelector(`[data-key="${key}"]`)).value = "";
  /** @type {HTMLElement | null} */ (root.querySelector(`[data-key="${keys[0]}"]`))?.focus();
}

/* ---------- Start ---------- */

for (const action of ["pointerdown", "keydown"]) addEventListener(action, () => { lastAction = Date.now(); });

// A setting still on its way would be lost if the page closed now.
addEventListener("beforeunload", (e) => { if (store.busy) e.preventDefault(); });

// Follows the time while the page is in use. Left alone, it lets the session expire.
setInterval(() => {
  if (store.view && !store.busy && !document.hidden && Date.now() - lastAction < REST) void store.read();
}, 60_000);

chooseLanguage(undefined);
try {
  const { name, language } = await request("GET", "health");
  dnsName = name;
  document.title = name;
  chooseLanguage(language);
} catch (e) {
  notify(e instanceof Error ? e.message : String(e), true);
}
await store.read();
if (store.view && chosen === DIAGNOSIS) diagnosis.open();
