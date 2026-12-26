// @ts-check
import { t } from "./language.js";

/** @typedef {Node | string | false | null | undefined} Child */

/**
 * Creates an element. Text always goes through text nodes, never through HTML.
 * @param {string} tag
 * @param {Record<string, any>} [properties] a name starting with "on" is an event, otherwise an attribute
 * @param {...(Child | Child[])} children
 * @returns {HTMLElement}
 */
export function el(tag, properties = {}, ...children) {
  const e = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === false || value === null) continue;
    if (key.startsWith("on")) e.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked") /** @type {any} */ (e)[key] = value;
    else e.setAttribute(key, value === true ? "" : String(value));
  }
  e.append(...children.flat().filter((x) => x !== false && x !== null && x !== undefined).map((x) => /** @type {Node | string} */ (x)));
  return e;
}

const PATHS = {
  plus: "M8 3v10M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  blocked: "M3.8 3.8l8.4 8.4M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
  clock: "M8 4.5V8l2.4 1.6M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
  settings: "M3 5h6M12 5h1M3 11h1M7 11h6M10.5 3.5v3M5.5 9.5v3",
};

/** @param {keyof typeof PATHS} name */
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}

/**
 * Replaces the content but keeps the text being typed and the focus, found through "data-key".
 * @param {HTMLElement} host
 * @param {...Node} content
 */
export function redraw(host, ...content) {
  const typed = new Map(
    [.../** @type {NodeListOf<HTMLInputElement>} */ (host.querySelectorAll("input[data-key]"))].map((i) => [i.dataset.key, i.value]),
  );
  const active = host.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset.key : undefined;
  host.replaceChildren(...content);
  for (const i of /** @type {NodeListOf<HTMLInputElement>} */ (host.querySelectorAll("input[data-key]"))) i.value = typed.get(i.dataset.key) ?? i.value;
  if (active) /** @type {HTMLElement | null} */ (host.querySelector(`[data-key="${CSS.escape(active)}"]`))?.focus({ preventScroll: true });
}

let timer = 0;
/** @param {string} message @param {boolean} [error] */
export function notify(message, error = false) {
  const host = /** @type {HTMLElement} */ (document.querySelector("dialog[open] .dialog-notice") ?? document.getElementById("notice"));
  host.replaceChildren(el("p", { class: error ? "notice error" : "notice" }, message));
  clearTimeout(timer);
  timer = window.setTimeout(() => host.replaceChildren(), error ? 9000 : 3500);
}

/**
 * Opens a dialog. `submit` returns true to close it.
 * @param {{ title: string, body: Node[], action: string, submit: () => Promise<boolean>, danger?: boolean, remove?: { text: string, run: () => void } | undefined }} o
 */
export function openDialog(o) {
  const button = /** @type {HTMLButtonElement} */ (el("button", { class: o.danger ? "button danger" : "button solid", type: "submit" }, o.action));
  const d = /** @type {HTMLDialogElement} */ (
    el(
      "dialog",
      { "aria-labelledby": "dialog-title", onclose: () => d.remove() },
      el(
        "form",
        {
          method: "dialog",
          onsubmit: async (/** @type {Event} */ e) => {
            e.preventDefault();
            button.disabled = true;
            if (await o.submit()) d.close();
            button.disabled = false;
          },
        },
        el("h2", { id: "dialog-title" }, o.title),
        el("div", { class: "dialog-body" }, o.body),
        el("div", { class: "dialog-notice", role: "alert" }),
        el(
          "footer",
          {},
          o.remove && el("button", { class: "button quiet red", type: "button", onclick: () => { d.close(); o.remove?.run(); } }, o.remove.text),
          el("span", { class: "spacer" }),
          el("button", { class: "button", type: "button", onclick: () => d.close() }, t("Cancel")),
          button,
        ),
      ),
    )
  );
  document.body.append(d);
  d.showModal();
}
