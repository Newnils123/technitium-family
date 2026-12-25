// @ts-check

/**
 * Crée un élément. Le texte passe toujours par des nœuds texte, jamais par du HTML.
 * @param {string} balise
 * @param {Record<string, any>} [proprietes] un nom en « on » est un évènement, sinon un attribut
 * @param {...(Node | string | false | null | undefined | (Node | string | false | null | undefined)[])} enfants
 * @returns {HTMLElement}
 */
export function el(balise, proprietes = {}, ...enfants) {
  const e = document.createElement(balise);
  for (const [cle, valeur] of Object.entries(proprietes)) {
    if (valeur === undefined || valeur === false || valeur === null) continue;
    if (cle.startsWith("on")) e.addEventListener(cle.slice(2), valeur);
    else if (cle === "value" || cle === "checked") /** @type {any} */ (e)[cle] = valeur;
    else e.setAttribute(cle, valeur === true ? "" : String(valeur));
  }
  e.append(...enfants.flat().filter((x) => x !== false && x !== null && x !== undefined).map((x) => /** @type {Node | string} */ (x)));
  return e;
}

const TRACES = {
  plus: "M8 3v10M3 8h10",
  fermer: "M4 4l8 8M12 4l-8 8",
  bloque: "M3.8 3.8l8.4 8.4M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
  horloge: "M8 4.5V8l2.4 1.6M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
  regler: "M3 5h6M12 5h1M3 11h1M7 11h6M10.5 3.5v3M5.5 9.5v3",
};

/** @param {keyof typeof TRACES} nom */
export function icone(nom) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icone");
  const trace = document.createElementNS(ns, "path");
  trace.setAttribute("d", TRACES[nom]);
  svg.append(trace);
  return svg;
}

/**
 * Remplace le contenu en gardant la saisie en cours et le curseur, repérés par « data-cle ».
 * @param {HTMLElement} hote
 * @param {...Node} contenu
 */
export function redessiner(hote, ...contenu) {
  const saisies = new Map(
    [.../** @type {NodeListOf<HTMLInputElement>} */ (hote.querySelectorAll("input[data-cle]"))].map((i) => [i.dataset.cle, i.value]),
  );
  const actif = hote.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset.cle : undefined;
  hote.replaceChildren(...contenu);
  for (const i of /** @type {NodeListOf<HTMLInputElement>} */ (hote.querySelectorAll("input[data-cle]"))) i.value = saisies.get(i.dataset.cle) ?? i.value;
  if (actif) /** @type {HTMLElement | null} */ (hote.querySelector(`[data-cle="${CSS.escape(actif)}"]`))?.focus({ preventScroll: true });
}

/** @param {number} n @param {string} un @param {string} plusieurs */
export function accorder(n, un, plusieurs) {
  return `${n} ${n > 1 ? plusieurs : un}`;
}

let minuterie = 0;
/** @param {string} message @param {boolean} [erreur] */
export function aviser(message, erreur = false) {
  const hote = /** @type {HTMLElement} */ (document.querySelector("dialog[open] .avis-dialogue") ?? document.getElementById("avis"));
  hote.replaceChildren(el("p", { class: erreur ? "avis erreur" : "avis" }, message));
  clearTimeout(minuterie);
  minuterie = window.setTimeout(() => hote.replaceChildren(), erreur ? 9000 : 3500);
}

/**
 * Ouvre une boîte de dialogue. `valider` rend vrai pour fermer.
 * @param {{ titre: string, corps: Node[], action: string, valider: () => Promise<boolean>, danger?: boolean, supprimer?: { texte: string, faire: () => void } | undefined }} o
 */
export function dialoguer(o) {
  const bouton = /** @type {HTMLButtonElement} */ (el("button", { class: o.danger ? "bouton danger" : "bouton plein", type: "submit" }, o.action));
  const d = /** @type {HTMLDialogElement} */ (
    el(
      "dialog",
      { "aria-labelledby": "titre-dialogue", onclose: () => d.remove() },
      el(
        "form",
        {
          method: "dialog",
          onsubmit: async (/** @type {Event} */ e) => {
            e.preventDefault();
            bouton.disabled = true;
            if (await o.valider()) d.close();
            bouton.disabled = false;
          },
        },
        el("h2", { id: "titre-dialogue" }, o.titre),
        el("div", { class: "corps-dialogue" }, o.corps),
        el("div", { class: "avis-dialogue", role: "alert" }),
        el(
          "footer",
          {},
          o.supprimer && el("button", { class: "bouton discret rouge", type: "button", onclick: () => { d.close(); o.supprimer?.faire(); } }, o.supprimer.texte),
          el("span", { class: "ressort" }),
          el("button", { class: "bouton", type: "button", onclick: () => d.close() }, "Annuler"),
          bouton,
        ),
      ),
    )
  );
  document.body.append(d);
  d.showModal();
}
