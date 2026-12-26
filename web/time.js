// @ts-check
/** @import { Schedule, View } from "./store.js" */
import { el } from "./dom.js";
import { enumerate, t } from "./language.js";

/** The week as shown, from Monday to Sunday; 0 = Sunday in the data. */
export const DAYS = /** @type {const} */ ([[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]]);

/** @param {string} time */
function minutes(time) {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
}

/** An exact sentence, so that no night is ambiguous. @param {Pick<Schedule, "days" | "start" | "end">} s */
export function when({ days, start, end }) {
  const everyDay = days.length === 0 || days.length === 7;
  const names = enumerate(DAYS.filter(([d]) => days.includes(d)).map(([, name]) => t(name)));
  const day = everyDay ? t("Every day") : `${names.charAt(0).toUpperCase()}${names.slice(1)}`;
  const values = { day, start, end };
  if (start === end) return start === "00:00" ? t("{day}, all day long", values) : t("{day}, from {start} to the same time the next day", values);
  if (minutes(end) > minutes(start) || end === "00:00") return t("{day}, from {start} to {end}", values);
  return t("{day}, from {start} to {end} the next day", values);
}

/** A band from noon to noon: a night reads in one stroke. @param {Schedule} s @param {View["time"]} time */
export function band(s, time) {
  const place = (/** @type {number} */ m) => (((m - 720 + 1440) % 1440) / 1440) * 100;
  const start = place(minutes(s.start));
  const end = place(minutes(s.end)) || 100;
  const slots = end > start ? [[start, end]] : [[start, 100], [0, end]];
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 10");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  /** @param {string} name @param {number} x @param {number} width */
  const block = (name, x, width) => {
    const r = document.createElementNS(ns, "rect");
    for (const [key, value] of Object.entries({ class: name, x, y: 0, width, height: 10 })) r.setAttribute(key, String(value));
    svg.append(r);
  };
  for (const [a = 0, b = 0] of slots) block("slot", a, b - a);
  for (const x of [25, 50, 75]) block("mark", x - 0.1, 0.2);
  block("now", Math.min(place(time.minutes), 99.4), 0.6);
  return el("div", { class: "band" }, svg, el("div", { class: "scale", "aria-hidden": "true" }, ["12:00", "18:00", "00:00", "06:00", "12:00"].map((x) => el("span", {}, x))));
}
