// @ts-check
/** @import { Horaire, Vue } from "./donnees.js" */
import { el } from "./outils.js";

/** Semaine affichée du lundi au dimanche ; 0 = dimanche dans les données. */
export const JOURS = /** @type {const} */ ([[1, "lundi"], [2, "mardi"], [3, "mercredi"], [4, "jeudi"], [5, "vendredi"], [6, "samedi"], [0, "dimanche"]]);

/** @param {string} heure */
function minutes(heure) {
  const [h = 0, m = 0] = heure.split(":").map(Number);
  return h * 60 + m;
}

/** Phrase exacte, pour qu'aucune nuit ne soit ambiguë. @param {Pick<Horaire, "jours" | "debut" | "fin">} h */
export function quand(h) {
  const tous = h.jours.length === 0 || h.jours.length === 7;
  const noms = JOURS.filter(([j]) => h.jours.includes(j)).map(([, nom]) => nom);
  const jours = tous ? "Tous les jours" : `${noms.length > 1 ? `${noms.slice(0, -1).join(", ")} et ${noms.at(-1)}` : noms[0]}`;
  const debut = `${jours.charAt(0).toUpperCase()}${jours.slice(1)}`;
  if (h.debut === h.fin) return h.debut === "00:00" ? `${debut}, toute la journée` : `${debut}, de ${h.debut} à la même heure le lendemain`;
  if (minutes(h.fin) > minutes(h.debut)) return `${debut}, de ${h.debut} à ${h.fin}`;
  return `${debut}, de ${h.debut} à ${h.fin}${h.fin === "00:00" ? "" : " le lendemain"}`;
}

/** Bande de midi à midi : une nuit s'y lit d'un seul trait. @param {Horaire} h @param {Vue["heure"]} heure */
export function bande(h, heure) {
  const place = (/** @type {number} */ m) => (((m - 720 + 1440) % 1440) / 1440) * 100;
  const debut = place(minutes(h.debut));
  const fin = place(minutes(h.fin)) || 100;
  const plages = fin > debut ? [[debut, fin]] : [[debut, 100], [0, fin]];
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 10");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  /** @param {string} classe @param {number} x @param {number} largeur */
  const bloc = (classe, x, largeur) => {
    const r = document.createElementNS(ns, "rect");
    for (const [cle, valeur] of Object.entries({ class: classe, x, y: 0, width: largeur, height: 10 })) r.setAttribute(cle, String(valeur));
    svg.append(r);
  };
  for (const [a = 0, b = 0] of plages) bloc("plage", a, b - a);
  for (const x of [25, 50, 75]) bloc("repere", x - 0.1, 0.2);
  bloc("maintenant", Math.min(place(heure.minutes), 99.4), 0.6);
  return el("div", { class: "bande" }, svg, el("div", { class: "graduations", "aria-hidden": "true" }, ...["12 h", "18 h", "minuit", "6 h", "12 h"].map((t) => el("span", {}, t))));
}
