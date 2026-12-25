// @ts-check
/** @import { Donnees, Vue } from "./donnees.js" */
/** @typedef {import("../src/diagnostic.ts").Verdict} Verdict */
/** @typedef {import("../src/depannage.ts").Refus & { verdict?: Verdict }} RefusExplique */
/** @typedef {{ disponible: boolean, enCours?: { profil: string, reste: number, refus: RefusExplique[] } }} Direct */

import { demander } from "./donnees.js";
import { accorder, aviser, el, icone } from "./outils.js";

const RELEVE = 3_000;

/** Répond à « pourquoi ce site est-il bloqué ? », pour un site saisi ou en direct sur les appareils d'un profil. */
export class PageDiagnostic {
  /** @type {{ domaine: string, verdicts: Verdict[] } | undefined} */
  #resultat;
  /** @type {Direct | undefined} */
  #direct;
  #fin = 0;
  #profil = "";
  #cherche = false;
  #minuterie = 0;

  /** @param {Donnees} donnees @param {() => void} dessiner */
  constructor(donnees, dessiner) {
    this.donnees = donnees;
    this.dessiner = dessiner;
  }

  /** Reprend un dépannage déjà en route, par exemple après un rechargement. */
  ouvrir() {
    void this.#relever();
  }

  fermer() {
    clearTimeout(this.#minuterie);
  }

  /** @param {Vue} vue */
  contenu(vue) {
    return el(
      "main",
      { class: "profil" },
      el("section", { class: "titre" }, el("h1", {}, "Un site ne marche pas ?"), el("p", { class: "aide" }, "Trouver la règle qui bloque, et l'autoriser au besoin.")),
      this.#verifier(),
      this.#enDirect(vue),
    );
  }

  /* ---------- Un site saisi ---------- */

  #verifier() {
    const r = this.#resultat;
    const bloques = r?.verdicts.filter((v) => v.etat === "bloque") ?? [];
    return el(
      "section",
      {},
      el("h2", {}, "Vérifier un site"),
      el(
        "form",
        {
          class: "ajout",
          onsubmit: (/** @type {Event} */ e) => {
            e.preventDefault();
            const champ = /** @type {HTMLInputElement} */ (/** @type {HTMLElement} */ (e.currentTarget).querySelector("input"));
            void this.#expliquer(champ.value);
          },
        },
        el("input", { "data-cle": "site-verifie", "aria-label": "Site à vérifier", placeholder: "exemple.com ou une adresse collée", required: true, spellcheck: "false", autocapitalize: "none" }),
        el("button", { class: "bouton plein", disabled: this.#cherche }, this.#cherche ? "Recherche…" : "Vérifier"),
      ),
      r &&
        el(
          "div",
          { class: "verdicts", role: "status" },
          el(
            "div",
            { class: "ligne-titre" },
            el("h3", {}, r.domaine),
            bloques.length > 1 && el("button", { class: "bouton", onclick: () => this.#autoriser(r.domaine, bloques.map((v) => v.profil)) }, `Autoriser pour les ${bloques.length} profils`),
          ),
          r.verdicts.every((v) => v.etat !== "bloque" && v.etat !== "autorise") && el("p", { class: "aide" }, "Aucun profil ne bloque ce site. S'il ne marche pas, le blocage vient peut-être d'un autre site qu'il utilise : lancer un dépannage en direct."),
          el("ul", { class: "refus" }, r.verdicts.map((v) => ligne(v.profil, "", v, v.etat === "bloque" && this.#bouton(r.domaine, v)))),
        ),
    );
  }

  /** @param {string} saisie */
  async #expliquer(saisie) {
    this.#cherche = true;
    this.dessiner();
    try {
      this.#resultat = await demander("POST", "diagnostic", { domaine: saisie });
    } catch (e) {
      this.donnees.echec(e);
    }
    this.#cherche = false;
    this.dessiner();
  }

  /* ---------- En direct ---------- */

  /** @param {Vue} vue */
  #enDirect(vue) {
    const s = this.#direct?.enCours;
    return el(
      "section",
      {},
      el("h2", {}, "Dépanner en direct"),
      s ? this.#seance(vue, s) : this.#depart(vue),
    );
  }

  /** @param {Vue} vue */
  #depart(vue) {
    if (this.#direct && !this.#direct.disponible) return el("p", { class: "vide" }, "Indisponible : la variable ADRESSE_PAGE n'est pas réglée.");
    const choix = /** @type {HTMLSelectElement} */ (
      el("select", { "aria-label": "Profil à dépanner", onchange: () => { this.#profil = choix.value; } }, vue.profils.filter((p) => p.reseaux.length > 0).map((p) => el("option", { value: p.nom }, p.nom)))
    );
    if (this.#profil) choix.value = this.#profil;
    return el(
      "div",
      { class: "direct" },
      el("p", { class: "aide" }, "Lève le filtrage d'un profil pendant 5 minutes et montre tout ce qu'il aurait bloqué, redirections comprises. Seule la liste Menaces reste active. Rien n'est enregistré : tout s'efface à la fin."),
      el(
        "form",
        { class: "ajout", onsubmit: (/** @type {Event} */ e) => { e.preventDefault(); void this.#envoyer("POST", { profil: choix.value }); } },
        choix,
        el("button", { class: "bouton plein" }, "Commencer"),
      ),
      el("p", { class: "aide" }, "Un appareil qui utilise son propre DNS (NextDNS, VPN, 4G) n'apparaît pas ici."),
    );
  }

  /** @param {Vue} vue @param {NonNullable<Direct["enCours"]>} s */
  #seance(vue, s) {
    const notes = new Map(vue.profils.flatMap((p) => p.reseaux.map((r) => [r.adresse.replace(/\/(32|128)$/, "").replace(/[[\]]/g, ""), r.note])));
    const reste = Math.max(0, Math.ceil((this.#fin - Date.now()) / 60_000));
    return el(
      "div",
      { class: "direct" },
      el(
        "div",
        { class: "ligne-titre" },
        el("p", { class: "resume" }, icone("horloge"), ` Filtrage levé pour ${s.profil}, encore ${accorder(reste, "minute", "minutes")}`),
        el("button", { class: "bouton", onclick: () => this.#envoyer("DELETE") }, "Rétablir le filtrage"),
      ),
      el("p", { class: "aide" }, "Attendre 30 secondes, puis rouvrir le site ou l'application sur l'appareil et aller jusqu'au bout. La liste se complète toutes les 10 secondes environ."),
      s.refus.length === 0
        ? el("p", { class: "vide", role: "status" }, "Rien à signaler pour l'instant.")
        : el(
            "ul",
            { class: "refus" },
            s.refus.map((r) => {
              const appareil = `${notes.get(r.appareil) || r.appareil}, ${accorder(r.nombre, "fois", "fois")}`;
              const autorise = r.verdict?.etat === "autorise";
              const action = !autorise && this.#bouton(r.domaine, r.verdict ?? { profil: s.profil, raisons: [] });
              return ligne(r.domaine, appareil, r.verdict, action, autorise ? "Autorisé" : r.refuse ? "Refusé" : "Bloqué d'habitude");
            }),
          ),
    );
  }

  /** @param {"POST" | "DELETE"} methode @param {unknown} [corps] */
  async #envoyer(methode, corps) {
    try {
      this.#recevoir(await demander(methode, "depannage", corps));
    } catch (e) {
      this.donnees.echec(e);
    }
  }

  async #relever() {
    try {
      this.#recevoir(await demander("GET", "depannage"));
    } catch (e) {
      this.donnees.echec(e);
    }
  }

  /** @param {Direct} direct */
  #recevoir(direct) {
    if (this.#direct?.enCours && !direct.enCours) aviser("Filtrage rétabli, tout est effacé");
    const change = Boolean(this.#direct?.enCours) !== Boolean(direct.enCours);
    this.#direct = direct;
    clearTimeout(this.#minuterie);
    if (direct.enCours) {
      this.#fin = Date.now() + direct.enCours.reste;
      this.#minuterie = window.setTimeout(() => void this.#relever(), RELEVE);
    }
    this.dessiner();
    // L'avertissement en haut de page suit le filtrage.
    if (change) void this.donnees.lire();
  }

  /* ---------- Autoriser ---------- */

  /** Une application ou un site ajouté à la main vise un domaine entier : l'autoriser aussi en entier. @param {string} domaine @param {Pick<Verdict, "profil" | "raisons" | "alias">} v */
  #bouton(domaine, v) {
    const regle = !v.alias && v.raisons.find((r) => r.sorte !== "liste");
    const cible = regle ? regle.domaine : domaine;
    return el(
      "button",
      { class: "bouton", "data-cle": `autoriser ${v.profil} ${domaine}`, "aria-label": `Autoriser ${cible} pour ${v.profil}`, onclick: () => this.#autoriser(cible, [v.profil]) },
      cible === domaine ? "Autoriser" : `Autoriser ${cible}`,
    );
  }

  /** @param {string} domaine @param {string[]} profils */
  async #autoriser(domaine, profils) {
    const pour = profils.length === 1 ? profils[0] : `${profils.length} profils`;
    if (!(await this.donnees.modifier("POST", "autorisations", { domaine, profils }, `${domaine} autorisé pour ${pour}. Réessayer dans 30 secondes.`))) return;
    if (this.#resultat) await this.#expliquer(this.#resultat.domaine);
    if (this.#direct?.enCours) await this.#relever();
  }
}

const ETATS = { bloque: "Bloqué", autorise: "Autorisé", libre: "Passe", "sans-filtrage": "Passe" };

/** @param {string} titre @param {string} detail @param {Verdict | undefined} v @param {HTMLElement | false} action */
function ligne(titre, detail, v, action, etat = v ? ETATS[v.etat] : "Refusé") {
  return el(
    "li",
    { class: etat.startsWith("Bloqué") || etat === "Refusé" ? "bloque" : "" },
    el("div", { class: "refus-texte" }, el("strong", {}, titre), detail && el("small", {}, detail)),
    el("div", { class: "refus-texte" }, el("span", {}, etat), el("small", {}, v ? expliquer(v) : "")),
    action,
  );
}

/** @param {Verdict} v */
function expliquer(v) {
  const [premiere, ...autres] = v.raisons;
  const incomplet = v.illisibles.length > 0 ? ` Liste illisible en ce moment : ${v.illisibles.join(", ")}.` : "";
  if (v.etat === "sans-filtrage") return "Le filtrage de ce profil est coupé.";
  if (!premiere) return `Aucune règle de cette page ne le bloque.${incomplet}`;
  if (v.etat === "autorise") return premiere.sorte === "site" ? `Site toujours autorisé : ${premiere.domaine}.` : `Exception prévue par la liste ${premiere.nom}.`;
  const textes = {
    site: `Site ajouté à la main : ${premiere.domaine}`,
    application: `Application ${premiere.nom}`,
    horaire: `Application ${premiere.nom}, bloquée à cette heure`,
    liste: `Liste ${premiere.nom}${premiere.categorie && premiere.categorie !== premiere.nom ? ` (${premiere.categorie})` : ""}`,
  };
  const alias = v.alias ? `Redirigé vers ${v.alias}. ` : "";
  return `${alias}${textes[premiere.sorte]}${autres.length > 0 ? `, et ${accorder(autres.length, "autre règle", "autres règles")}` : ""}.${incomplet}`;
}
