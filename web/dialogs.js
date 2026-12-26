// @ts-check
/** @import { Store, Profile, Application, Schedule } from "./store.js" */
import { el, notify, openDialog } from "./dom.js";
import { count, t } from "./language.js";
import { DAYS, when } from "./time.js";

/** @param {string} id @param {string} name @param {Record<string, any>} [properties] @param {string} [help] */
function field(id, name, properties = {}, help) {
  const input = /** @type {HTMLInputElement} */ (el("input", { id, ...properties }));
  return { input, block: el("div", { class: "field" }, el("label", { for: id }, name), input, help && el("small", {}, help)) };
}

/**
 * Checkboxes. @param {string} name @param {readonly (readonly [string, string])[]} choices value and text
 * @param {Iterable<string>} ticked @param {string} [className] @param {boolean} [all] offers to tick everything in one click
 */
function boxes(name, choices, ticked, className = "boxes", all = false) {
  const initial = new Set(ticked);
  const inputs = choices.map(([value]) => /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", value, checked: initial.has(value) })));
  const toggle = () => {
    const tick = inputs.some((i) => !i.checked);
    for (const i of inputs) i.checked = tick;
  };
  return {
    block: el(
      "fieldset",
      { class: className },
      el("legend", {}, name, all && el("button", { type: "button", class: "link", "aria-label": t("Tick or untick all: {name}", { name }), onclick: toggle }, t("All"))),
      choices.map(([, text], i) => el("label", { class: "box" }, inputs[i], el("span", {}, text))),
    ),
    read: () => inputs.filter((i) => i.checked).map((i) => i.value),
  };
}

/** Asks before deleting something. @param {string} title @param {string} text @param {string} action @param {() => Promise<boolean>} submit @param {boolean} [danger] */
export function confirm(title, text, action, submit, danger = true) {
  openDialog({ title, body: [el("p", {}, text)], action, danger, submit });
}

/** @param {Store} store @param {(name: string) => void} choose */
export function newProfileDialog(store, choose) {
  const name = field("p-name", t("Name"), { required: true, maxlength: 50, autocomplete: "off" });
  const origin = /** @type {HTMLSelectElement} */ (
    el(
      "select",
      { id: "p-origin" },
      el("optgroup", { label: t("Templates") }, store.view?.templates.map((x) => el("option", { value: `template ${x.key}` }, t(x.name)))),
      el("optgroup", { label: t("Others") }, el("option", { value: "" }, t("Empty profile")), store.view?.profiles.map((p) => el("option", { value: `copy ${p.name}` }, t("Copy of {name}", { name: p.name })))),
    )
  );
  const help = el("small", {});
  const explain = () => {
    const [kind, ...rest] = origin.value.split(" ");
    const template = store.view?.templates.find((x) => x.key === rest.join(" "));
    help.textContent = kind === "template" ? t(template?.description ?? "") : kind === "copy" ? t("Takes its lists, applications and sites, without the devices.") : t("Nothing is blocked at first.");
  };
  origin.addEventListener("change", explain);
  origin.value = "template family";
  explain();
  openDialog({
    title: t("New profile"),
    body: [name.block, el("div", { class: "field" }, el("label", { for: "p-origin" }, t("Starting point")), origin, help)],
    action: t("Create profile"),
    submit: async () => {
      const value = name.input.value.trim();
      const [kind, ...rest] = origin.value.split(" ");
      const done = await store.change("POST", "profiles", { name: value, ...(kind ? { [kind]: rest.join(" ") } : {}) }, t("Profile created"));
      if (done) choose(value);
      return done;
    },
  });
}

/** @param {Store} store @param {Profile} p @param {string | undefined} current */
export function templateDialog(store, p, current) {
  const { view } = store;
  if (!view) return;
  const choices = view.templates.map((x) => /** @type {HTMLInputElement} */ (el("input", { type: "radio", name: "template", value: x.key, required: true, checked: x.key === current })));
  openDialog({
    title: t("Template for “{name}”", { name: p.name }),
    body: [
      el("p", { class: "help" }, t("Replaces the lists and the blocked applications. Devices, schedules and sites do not change.")),
      el(
        "div",
        { class: "templates", role: "radiogroup", "aria-label": t("Template") },
        view.templates.map((x, i) =>
          el(
            "label",
            { class: "template" },
            choices[i],
            el(
              "span",
              {},
              el("strong", {}, t(x.name)),
              el("span", {}, t(x.description)),
              el("small", {}, t("Lists: {names}.", { names: x.lists.map((u) => t(view.lists.find((l) => l.url === u)?.name ?? "")).join(", ") }), x.categories.length > 0 && ` ${t("Applications: {names}.", { names: x.categories.map((c) => t(c)).join(", ") })}`),
            ),
          ),
        ),
      ),
    ],
    action: t("Apply template"),
    submit: () => store.change("PUT", `template/${encodeURIComponent(p.name)}`, { template: choices.find((c) => c.checked)?.value }, t("Template applied")),
  });
}

/** @param {Store} store @param {Profile} p @param {(name: string) => void} choose */
export function renameDialog(store, p, choose) {
  const name = field("p-name", t("Name"), { required: true, maxlength: 50, value: p.name, autocomplete: "off" });
  openDialog({
    title: t("Rename “{name}”", { name: p.name }),
    body: [name.block],
    action: t("Rename"),
    submit: async () => {
      const value = name.input.value.trim();
      const body = () => ({ ...store.view?.profiles.find((x) => x.name === p.name), name: value });
      const done = await store.change("PUT", `profiles/${encodeURIComponent(p.name)}`, body, t("Profile renamed"));
      if (done) choose(value);
      return done;
    },
  });
}

/** @param {Store} store @param {Application | undefined} a @param {string} profile */
export function applicationDialog(store, a, profile) {
  const { view } = store;
  if (!view) return;
  const fromCatalog = (a?.catalog.length ?? 0) > 0;
  const name = field("a-name", t("Name"), { required: true, maxlength: 50, value: a?.name ?? "", autocomplete: "off" });
  const extras = /** @type {HTMLTextAreaElement} */ (el("textarea", { id: "a-sites", rows: 6, spellcheck: "false", autocapitalize: "none", placeholder: "example.com" }));
  extras.value = a?.extras.join("\n") ?? "";
  const profiles = boxes(
    t("Block at all times for"),
    view.profiles.map((p) => /** @type {const} */ ([p.name, p.name])),
    a ? view.profiles.filter((p) => p.applications.includes(a.id)).map((p) => p.name) : [profile],
  );
  openDialog({
    title: a?.name ?? t("New group of sites"),
    body: [
      ...(fromCatalog ? [] : [name.block]),
      profiles.block,
      el("div", { class: "field" }, el("label", { for: "a-sites" }, fromCatalog ? t("Extra sites") : t("Sites")), extras, el("small", {}, t("One per line. Subdomains are included."))),
      ...(a && fromCatalog
        ? [el("details", {}, el("summary", {}, count(a.catalog.length, "{n} site from the public catalog, updated every week", "{n} sites from the public catalog, updated every week")), el("p", { class: "domains" }, a.catalog.join("\n")))]
        : []),
    ],
    action: a ? t("Save") : t("Create group"),
    submit: () => {
      const value = { name: name.input.value, extras: extras.value.split(/[\s,;]+/).filter(Boolean), profiles: profiles.read() };
      return store.change(a ? "PUT" : "POST", a ? `applications/${a.id}` : "applications", value, a ? t("Saved") : t("Group created"));
    },
    remove:
      a && !fromCatalog
        ? { text: t("Delete group"), run: () => confirm(t("Delete “{name}”?", { name: a.name }), t("This group will no longer block its sites."), t("Delete group"), () => store.change("DELETE", `applications/${a.id}`, null, t("Group deleted"))) }
        : undefined,
  });
}

/** @param {Store} store @param {Schedule | undefined} s @param {string} profile */
export function scheduleDialog(store, s, profile) {
  const { view } = store;
  if (!view) return;
  const name = field("s-name", t("Name"), { required: true, maxlength: 50, value: s?.name ?? "", placeholder: t("School nights"), autocomplete: "off" });
  const start = field("s-start", t("Start"), { type: "time", required: true, value: s?.start ?? "21:00" });
  const end = field("s-end", t("End"), { type: "time", required: true, value: s?.end ?? "07:00" });
  const days = boxes(t("Days on which the slot starts"), DAYS.map(([d, text]) => /** @type {const} */ ([String(d), t(text)])), s && s.days.length > 0 ? s.days.map(String) : DAYS.map(([d]) => String(d)), "boxes days");
  const profiles = boxes(t("For"), view.profiles.map((p) => /** @type {const} */ ([p.name, p.name])), s?.profiles ?? [profile]);
  const groups = [...Map.groupBy(view.applications, (a) => a.category)].map(([category, apps]) => boxes(t(category), apps.map((a) => /** @type {const} */ ([a.id, a.name])), s?.applications ?? [], "boxes", true));
  const note = el("p", { class: "note", role: "status" });
  const readDays = () => days.read().map(Number);
  const update = () => {
    const chosen = readDays();
    note.textContent = chosen.length === 0 ? t("Choose at least one day.") : start.input.value && end.input.value ? `${when({ days: chosen, start: start.input.value, end: end.input.value })}.` : "";
  };
  for (const e of [start.block, end.block, days.block]) e.addEventListener("input", update);
  update();
  openDialog({
    title: s ? t("Edit schedule") : t("New schedule"),
    body: [name.block, profiles.block, days.block, el("div", { class: "times" }, start.block, end.block), note, el("h3", {}, t("Applications blocked during the slot")), el("div", { class: "groups" }, groups.map((g) => g.block))],
    action: s ? t("Save") : t("Create schedule"),
    submit: async () => {
      const chosen = readDays();
      if (chosen.length === 0) {
        notify(t("Choose at least one day."), true);
        return false;
      }
      const value = {
        name: name.input.value, active: s?.active ?? true, profiles: profiles.read(), applications: groups.flatMap((g) => g.read()),
        days: chosen.length === 7 ? [] : chosen, start: start.input.value, end: end.input.value,
      };
      return store.change(s ? "PUT" : "POST", s ? `schedules/${s.id}` : "schedules", value, s ? t("Saved") : t("Schedule created and active"));
    },
    remove: s && { text: t("Delete schedule"), run: () => confirm(t("Delete “{name}”?", { name: s.name }), t("To stop it for a while only, pause it instead."), t("Delete schedule"), () => store.change("DELETE", `schedules/${s.id}`, null, t("Schedule deleted"))) },
  });
}

/** @param {Store} store */
export function listDialog(store) {
  const name = field("l-name", t("Name"), { required: true, maxlength: 50, autocomplete: "off" });
  const url = field("l-url", t("Address"), { type: "url", required: true, pattern: "https://.*", placeholder: "https://", autocomplete: "off" });
  const format = /** @type {HTMLSelectElement} */ (el("select", { id: "l-format" }, el("option", { value: "adblock" }, "AdBlock (||example.com^)"), el("option", { value: "domains" }, t("One site per line, or a hosts file"))));
  openDialog({
    title: t("Add a list"),
    body: [name.block, url.block, el("div", { class: "field" }, el("label", { for: "l-format" }, t("Format")), format), el("p", { class: "help" }, t("It joins the catalog. Then turn it on in each profile that needs it."))],
    action: t("Add list"),
    submit: () => store.change("POST", "lists", { name: name.input.value, url: url.input.value, format: format.value }, t("List added to the catalog")),
  });
}
