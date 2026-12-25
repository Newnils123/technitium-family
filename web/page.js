// @ts-check
/** @import { Vue, Profil, Application, Horaire } from "./donnees.js" */

import { demander, Donnees, ErreurServeur } from "./donnees.js";
import { dialogueApplication, dialogueHoraire, dialogueListe, dialogueModele, dialogueNouveauProfil, dialogueRenommer, confirmer } from "./dialogues.js";
import { PageDiagnostic } from "./diagnostic.js";
import { accorder, aviser, el, icone, redessiner } from "./outils.js";
import { bande, quand } from "./temps.js";

const racine = /** @type {HTMLElement} */ (document.getElementById("racine"));
const PAR_DEFAUT = ["0.0.0.0/0", "[::]/0"];
const REPOS = 10 * 60_000;
/** Repère de la page de diagnostic dans l'adresse. */
const DIAGNOSTIC = "/diagnostic";

let nomDns = "DNS";
let choisi = decodeURIComponent(location.hash.slice(1));
let recherche = "";
let dernierGeste = Date.now();

const donnees = new Donnees({ dessiner, sortir: afficherConnexion });
const diagnostic = new PageDiagnostic(donnees, dessiner);

/* ---------- Connexion ---------- */

function afficherConnexion() {
  diagnostic.fermer();
  document.querySelectorAll("dialog").forEach((d) => d.close());
  const nom = /** @type {HTMLInputElement} */ (el("input", { id: "nom", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false" }));
  const passe = /** @type {HTMLInputElement} */ (el("input", { id: "passe", type: "password", autocomplete: "current-password", required: true }));
  const code = /** @type {HTMLInputElement} */ (el("input", { id: "code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6 }));
  const champCode = el("div", { class: "champ", hidden: true }, el("label", { for: "code" }, "Code à 6 chiffres"), code);
  const erreur = el("p", { class: "erreur-champ", role: "alert" });
  const bouton = /** @type {HTMLButtonElement} */ (el("button", { class: "bouton plein", type: "submit" }, "Se connecter"));
  const entrer = async (/** @type {Event} */ e) => {
    e.preventDefault();
    bouton.disabled = true;
    erreur.textContent = "";
    try {
      await demander("POST", "connexion", { utilisateur: nom.value, motDePasse: passe.value, code: code.value });
      await donnees.lire();
      if (choisi === DIAGNOSTIC) diagnostic.ouvrir();
    } catch (x) {
      erreur.textContent = x instanceof Error ? x.message : String(x);
      if (x instanceof ErreurServeur && x.code === 428) {
        champCode.hidden = false;
        code.focus();
      }
    }
    bouton.disabled = false;
  };
  racine.replaceChildren(
    el(
      "main",
      { class: "connexion" },
      el("h1", {}, nomDns),
      el("p", { class: "aide" }, "Se connecter avec son compte Technitium."),
      el(
        "form",
        { onsubmit: entrer },
        el("div", { class: "champ" }, el("label", { for: "nom" }, "Nom"), nom),
        el("div", { class: "champ" }, el("label", { for: "passe" }, "Mot de passe"), passe),
        champCode,
        erreur,
        bouton,
      ),
    ),
  );
  nom.focus();
}

async function seDeconnecter() {
  await demander("POST", "deconnexion").catch(() => undefined);
  donnees.vue = undefined;
  afficherConnexion();
}

/* ---------- Page ---------- */

function dessiner() {
  const { vue } = donnees;
  if (!vue) return;
  const profil = vue.profils.find((p) => p.nom === choisi) ?? vue.profils[0];
  if (profil && choisi !== DIAGNOSTIC) choisi = profil.nom;
  redessiner(
    racine,
    el(
      "header",
      { class: "entete" },
      el("p", { class: "nom-dns" }, nomDns),
      el("p", { class: "heure" }, `Heure du serveur : ${texteHeure(vue.heure.minutes)}`),
      el("button", { class: "bouton discret", onclick: seDeconnecter }, "Se déconnecter"),
    ),
    ...(vue.leve ? [el("p", { class: "alerte", role: "status" }, `Dépannage en cours : le filtrage de ${vue.leve} est levé.`)] : []),
    ...(vue.alerte ? [el("p", { class: "alerte", role: "alert" }, vue.alerte)] : []),
    el(
      "div",
      { class: "plan" },
      navigation(vue),
      choisi === DIAGNOSTIC
        ? diagnostic.contenu(vue)
        : profil
        ? el("main", { class: "profil" }, titre(vue, profil), appareils(profil), horaires(vue, profil), applications(vue, profil), listes(vue, profil), sites(profil))
        : el("main", { class: "profil" }, el("p", {}, "Aucun profil. En créer un pour commencer à filtrer.")),
    ),
  );
}

/** @param {number} minutes */
function texteHeure(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** @param {string} nom */
function choisir(nom) {
  if (choisi === DIAGNOSTIC) diagnostic.fermer();
  choisi = nom;
  recherche = "";
  history.replaceState(null, "", `#${encodeURIComponent(nom)}`);
  // La recherche et les saisies en cours concernaient l'autre profil.
  racine.querySelectorAll("main input").forEach((i) => (/** @type {HTMLInputElement} */ (i).value = ""));
  dessiner();
  scrollTo({ top: 0 });
  if (nom === DIAGNOSTIC) diagnostic.ouvrir();
}

/** @param {Vue} vue */
function navigation(vue) {
  return el(
    "nav",
    { class: "profils", "aria-label": "Profils" },
    el(
      "button",
      { "data-cle": "diagnostic", class: "onglet appel", "aria-current": choisi === DIAGNOSTIC && "page", onclick: () => choisir(DIAGNOSTIC) },
      el("span", { class: "onglet-nom" }, "Un site ne marche pas ?"),
      el("span", { class: "onglet-resume" }, "Trouver ce qui le bloque"),
    ),
    el(
      "ul",
      {},
      vue.profils.map((p) => {
        const n = new Set([...p.applications, ...(vue.enCours[p.nom] ?? [])]).size;
        const resume = !p.filtrage ? "Rien n'est filtré" : n > 0 ? accorder(n, "application bloquée", "applications bloquées") : "Aucune application bloquée";
        return el(
          "li",
          {},
          el(
            "button",
            { "data-cle": `profil ${p.nom}`, class: p.filtrage ? "onglet" : "onglet inactif", "aria-current": p.nom === choisi && "page", onclick: () => choisir(p.nom) },
            el("span", { class: "onglet-nom" }, p.nom),
            el("span", { class: "onglet-resume" }, resume),
          ),
        );
      }),
    ),
    el("button", { class: "bouton", onclick: () => dialogueNouveauProfil(donnees, choisir) }, icone("plus"), "Nouveau profil"),
  );
}

/** Modèle qui correspond exactement au profil. @param {Vue} vue @param {Profil} p */
function modeleActuel(vue, p) {
  const pareil = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((x) => b.includes(x));
  return vue.modeles.find((m) => pareil(m.listes, p.listes) && pareil(vue.applications.filter((a) => m.categories.includes(a.categorie)).map((a) => a.id), p.applications));
}

/** @param {Vue} vue @param {Profil} p */
function titre(vue, p) {
  const chemin = encodeURIComponent(p.nom);
  const modele = modeleActuel(vue, p);
  return el(
    "section",
    { class: "titre" },
    el(
      "div",
      { class: "ligne-titre" },
      el("h1", {}, p.nom),
      el("button", { class: "bouton", onclick: () => dialogueRenommer(donnees, p, choisir) }, "Renommer"),
      !p.parDefaut &&
        el(
          "button",
          {
            class: "bouton discret rouge",
            onclick: () =>
              confirmer(`Supprimer « ${p.nom} » ?`, "Ses appareils passeront au profil des appareils inconnus. Ses horaires seront supprimés s'ils ne concernent personne d'autre.", "Supprimer le profil", () =>
                donnees.modifier("DELETE", `profils/${chemin}`, null, "Profil supprimé"),
              ),
          },
          "Supprimer",
        ),
    ),
    interrupteur(`filtrage ${p.nom}`, "Filtrage", p.filtrage ? "Les règles ci-dessous s'appliquent." : "Coupé : tout passe, y compris les sites dangereux.", p.filtrage, (actif) =>
      donnees.regler(p.nom, (x) => { x.filtrage = actif; }),
    ),
    el(
      "p",
      { class: "modele-actuel" },
      el("span", {}, modele ? `Modèle : ${modele.nom}` : "Réglage personnel"),
      el("button", { class: "bouton", onclick: () => dialogueModele(donnees, p, modele?.cle) }, modele ? "Changer de modèle" : "Partir d'un modèle"),
    ),
  );
}

/** @param {string} cle @param {string} nom @param {string} aide @param {boolean} actif @param {(actif: boolean) => void} changer */
function interrupteur(cle, nom, aide, actif, changer) {
  return el(
    "label",
    { class: "interrupteur" },
    el("input", { type: "checkbox", role: "switch", "data-cle": cle, checked: actif, onchange: (/** @type {Event} */ e) => changer(/** @type {HTMLInputElement} */ (e.target).checked) }),
    el("span", { class: "levier", "aria-hidden": "true" }),
    el("span", { class: "interrupteur-texte" }, el("span", {}, nom), aide && el("small", {}, aide)),
  );
}

/** @param {Profil} p */
function appareils(p) {
  const chemin = `profils/${encodeURIComponent(p.nom)}`;
  const ajouter = async (/** @type {Event} */ e) => {
    e.preventDefault();
    const [adresse, note] = champs(e);
    if (!adresse) return;
    const reseau = { adresse: adresse.value, note: note?.value ?? "" };
    const envoi = () => ({ ...actuel(p.nom), reseaux: [...(actuel(p.nom)?.reseaux ?? []), reseau] });
    if (await donnees.modifier("PUT", chemin, envoi, "Appareil ajouté")) viderPuisReprendre(["adresse", "note"]);
  };
  return el(
    "section",
    {},
    el("h2", {}, "Appareils"),
    el("p", { class: "aide" }, "Une plage couvre tout un réseau (10.0.20.0/24), une adresse seule un appareil. Le plus précis l'emporte."),
    p.reseaux.length === 0 && el("p", { class: "vide" }, "Aucun appareil n'utilise ce profil pour l'instant."),
    el(
      "ul",
      { class: "etiquettes" },
      p.reseaux.map((r) => {
        const inconnus = PAR_DEFAUT.includes(r.adresse);
        return el(
          "li",
          { class: "etiquette" },
          el("span", {}, el("strong", {}, r.note || (inconnus ? "Appareils inconnus" : r.adresse)), (r.note || inconnus) && el("small", {}, r.adresse)),
          !inconnus &&
            el(
              "button",
              {
                class: "croix",
                "aria-label": `Retirer ${r.note || r.adresse}`,
                onclick: () => donnees.modifier("PUT", chemin, () => ({ ...actuel(p.nom), reseaux: actuel(p.nom)?.reseaux.filter((x) => x.adresse !== r.adresse) }), "Appareil retiré"),
              },
              icone("fermer"),
            ),
        );
      }),
    ),
    el(
      "form",
      { class: "ajout", onsubmit: ajouter },
      el("input", { "data-cle": "adresse", "aria-label": "Adresse ou plage", placeholder: "10.0.20.15", required: true, spellcheck: "false" }),
      el("input", { "data-cle": "note", "aria-label": "Nom de l'appareil", placeholder: "Nom, par exemple Tablette", maxlength: 60 }),
      el("button", { class: "bouton" }, icone("plus"), "Ajouter"),
    ),
    !p.parDefaut &&
      el(
        "button",
        {
          class: "lien",
          onclick: () =>
            confirmer("Changer le profil des appareils inconnus ?", `Tout appareil sans profil suivra « ${p.nom} ».`, "Changer", () =>
              donnees.modifier("PUT", `profil-par-defaut/${encodeURIComponent(p.nom)}`, null, "Profil des appareils inconnus changé"),
            ),
        },
        "Utiliser ce profil pour les appareils inconnus",
      ),
  );
}

/** @param {Vue} vue @param {Profil} p */
function applications(vue, p) {
  const categories = Map.groupBy(vue.applications, (a) => a.categorie);
  const corps = el("div", { class: "tableau" });
  const remplir = () => {
    const mot = simplifier(recherche);
    const blocs = [...categories].flatMap(([categorie, toutes]) => {
      const visibles = toutes.filter((a) => simplifier(`${a.nom} ${categorie}`).includes(mot));
      if (visibles.length === 0) return [];
      const toutBloque = toutes.every((a) => p.applications.includes(a.id));
      const ids = toutes.map((a) => a.id);
      return [
        el(
          "div",
          { class: "rangee" },
          el(
            "div",
            { class: "rangee-titre" },
            el("h3", {}, categorie),
            el(
              "button",
              { class: "lien", "data-cle": `tout ${categorie}`, onclick: () => donnees.regler(p.nom, (x) => { x.applications = [...x.applications.filter((i) => !ids.includes(i)), ...(toutBloque ? [] : ids)]; }) },
              toutBloque ? "Tout autoriser" : "Tout bloquer",
            ),
          ),
          el("ul", { class: "disjoncteurs" }, visibles.map((a) => disjoncteur(vue, p, a))),
        ),
      ];
    });
    redessiner(corps, ...(blocs.length > 0 ? blocs : [el("p", { class: "vide" }, "Aucune application de ce nom. Un groupe de sites peut la remplacer.")]));
  };
  remplir();
  return el(
    "section",
    {},
    el(
      "div",
      { class: "ligne-titre" },
      el("h2", {}, "Applications"),
      el("input", {
        type: "search", "data-cle": "recherche", "aria-label": "Chercher une application", placeholder: "Chercher", value: recherche,
        oninput: (/** @type {Event} */ e) => { recherche = /** @type {HTMLInputElement} */ (e.target).value; remplir(); },
      }),
      el("button", { class: "bouton", onclick: () => dialogueApplication(donnees, undefined, p.nom) }, icone("plus"), "Nouveau groupe de sites"),
    ),
    el(
      "p",
      { class: "aide legende" },
      "Un clic bloque ou autorise tout le temps.",
      el("span", { class: "cle bloquee" }, icone("bloque"), "Bloquée"),
      el("span", { class: "cle horaire" }, icone("horloge"), "Bloquée selon l'horaire"),
    ),
    corps,
  );
}

/** @param {string} t */
function simplifier(t) {
  return t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** @param {Vue} vue @param {Profil} p @param {Application} a */
function disjoncteur(vue, p, a) {
  const bloquee = p.applications.includes(a.id);
  const maintenant = !bloquee && (vue.enCours[p.nom]?.includes(a.id) ?? false);
  const prevue = !bloquee && vue.horaires.some((h) => h.actif && h.profils.includes(p.nom) && h.applications.includes(a.id));
  const etat = bloquee ? "bloquée" : maintenant ? "bloquée en ce moment par un horaire" : prevue ? "bloquée selon l'horaire" : "autorisée";
  return el(
    "li",
    { class: `disjoncteur ${bloquee ? "bloquee" : prevue ? "horaire" : ""} ${maintenant ? "maintenant" : ""}` },
    el(
      "button",
      {
        class: "disjoncteur-corps",
        "data-cle": `app ${a.id}`,
        "aria-pressed": String(bloquee),
        title: `${a.nom} : ${etat}`,
        onclick: () => donnees.regler(p.nom, (x) => { x.applications = [...x.applications.filter((i) => i !== a.id), ...(bloquee ? [] : [a.id])]; }),
      },
      bloquee ? icone("bloque") : prevue ? icone("horloge") : el("span", { class: "voyant", "aria-hidden": "true" }),
      el("span", {}, a.nom),
      prevue && el("span", { class: "invisible" }, `, ${etat}`),
    ),
    el("button", { class: "reglage", "data-cle": `reglage ${a.id}`, "aria-label": `Régler ${a.nom}`, title: `Sites et profils de ${a.nom}`, onclick: () => dialogueApplication(donnees, a, p.nom) }, icone("regler")),
  );
}

/** @param {Vue} vue @param {Profil} p */
function horaires(vue, p) {
  const siens = vue.horaires.filter((h) => h.profils.includes(p.nom));
  const autres = vue.horaires.filter((h) => !h.profils.includes(p.nom));
  return el(
    "section",
    {},
    el("div", { class: "ligne-titre" }, el("h2", {}, "Horaires"), el("button", { class: "bouton", onclick: () => dialogueHoraire(donnees, undefined, p.nom) }, icone("plus"), "Nouvel horaire")),
    siens.length === 0 && el("p", { class: "vide" }, "Aucun horaire. En créer un pour bloquer des applications le soir ou pendant les devoirs."),
    siens.map((h) => ligneHoraire(vue, h)),
    autres.length > 0 && el("p", { class: "aide" }, "Pour d'autres profils : ", autres.flatMap((h, i) => [i > 0 ? ", " : "", el("button", { class: "lien", onclick: () => dialogueHoraire(donnees, h, p.nom) }, h.nom)])),
  );
}

/** @param {Vue} vue @param {Horaire} h */
function ligneHoraire(vue, h) {
  const noms = h.applications.flatMap((id) => vue.applications.find((a) => a.id === id)?.nom ?? []);
  const { id, ...reste } = h;
  return el(
    "article",
    { class: h.actif ? "horaire-ligne" : "horaire-ligne en-pause" },
    el(
      "div",
      { class: "horaire-texte" },
      el("h3", {}, h.nom),
      el("p", {}, quand(h)),
      el("p", { class: "aide" }, `${noms.slice(0, 6).join(", ")}${noms.length > 6 ? ` et ${accorder(noms.length - 6, "autre", "autres")}` : ""}. Pour ${h.profils.join(", ")}.`),
    ),
    bande(h, vue.heure),
    el(
      "div",
      { class: "horaire-actions" },
      interrupteur(`horaire ${id}`, h.actif ? "Actif" : "En pause", "", h.actif, (actif) => void donnees.modifier("PUT", `horaires/${id}`, { ...reste, actif }, actif ? "Horaire activé" : "Horaire mis en pause")),
      el("button", { class: "bouton", onclick: () => dialogueHoraire(donnees, h, choisi) }, "Modifier"),
    ),
  );
}

/** @param {Vue} vue @param {Profil} p */
function listes(vue, p) {
  return el(
    "section",
    {},
    el("div", { class: "ligne-titre" }, el("h2", {}, "Listes de blocage"), el("button", { class: "bouton", onclick: () => dialogueListe(donnees) }, icone("plus"), "Ajouter une liste")),
    el("p", { class: "aide" }, "Des listes publiques, mises à jour chaque jour par Technitium."),
    [...Map.groupBy(vue.listes, (l) => l.categorie ?? "Autres listes")].map(([categorie, siennes]) =>
      el("div", { class: "rangee" }, el("h3", { class: "rangee-titre" }, categorie), el("div", { class: "listes" }, siennes.map((l) => ligneListe(p, l)))),
    ),
  );
}

/** @param {Profil} p @param {Vue["listes"][number]} l */
function ligneListe(p, l) {
  return el(
    "div",
    { class: "liste" },
    interrupteur(`liste ${l.url}`, l.nom, l.description ?? new URL(l.url).hostname, p.listes.includes(l.url), (actif) =>
      donnees.regler(p.nom, (x) => { x.listes = [...x.listes.filter((u) => u !== l.url), ...(actif ? [l.url] : [])]; }),
    ),
    l.personnelle &&
      el(
        "button",
        { class: "croix", "aria-label": `Supprimer la liste ${l.nom}`, onclick: () => confirmer(`Supprimer la liste « ${l.nom} » ?`, "Elle sera retirée de tous les profils.", "Supprimer la liste", () => donnees.modifier("DELETE", "listes", { url: l.url }, "Liste supprimée")) },
        icone("fermer"),
      ),
  );
}

/** @param {Profil} p */
function sites(p) {
  return el(
    "section",
    {},
    el("h2", {}, "Sites"),
    el("p", { class: "aide" }, "Chaque site compte avec ses sous-domaines. Un site toujours autorisé passe avant tout le reste."),
    el("div", { class: "deux" }, colonneSites(p, "bloques", "Toujours bloqués"), colonneSites(p, "autorises", "Toujours autorisés")),
  );
}

/** @param {Profil} p @param {"bloques" | "autorises"} sorte @param {string} nom */
function colonneSites(p, sorte, nom) {
  const ajouter = async (/** @type {Event} */ e) => {
    e.preventDefault();
    const [champ] = champs(e);
    if (!champ) return;
    const nouveaux = champ.value.split(/[\s,;]+/).filter(Boolean);
    const envoi = () => ({ ...actuel(p.nom), [sorte]: [...(actuel(p.nom)?.[sorte] ?? []), ...nouveaux] });
    if (await donnees.modifier("PUT", `profils/${encodeURIComponent(p.nom)}`, envoi, "Enregistré")) viderPuisReprendre([sorte]);
  };
  return el(
    "div",
    { class: `sites ${sorte}` },
    el("h3", {}, nom),
    el(
      "ul",
      {},
      p[sorte].map((d) =>
        el("li", {}, el("span", {}, d), el("button", { class: "croix", "aria-label": `Retirer ${d}`, onclick: () => donnees.regler(p.nom, (x) => { x[sorte] = x[sorte].filter((y) => y !== d); }) }, icone("fermer"))),
      ),
    ),
    p[sorte].length === 0 && el("p", { class: "vide" }, "Aucun site."),
    el(
      "form",
      { class: "ajout", onsubmit: ajouter },
      el("input", { "data-cle": sorte, "aria-label": `Site à ajouter : ${nom.toLowerCase()}`, placeholder: "exemple.com", required: true, spellcheck: "false", autocapitalize: "none" }),
      el("button", { class: "bouton" }, icone("plus"), "Ajouter"),
    ),
  );
}

/** @param {string} nom */
function actuel(nom) {
  return donnees.vue?.profils.find((p) => p.nom === nom);
}

/** @param {Event} e @returns {HTMLInputElement[]} */
function champs(e) {
  return [.../** @type {HTMLFormElement} */ (e.currentTarget ?? e.target).querySelectorAll("input")];
}

/** @param {string[]} cles */
function viderPuisReprendre(cles) {
  for (const cle of cles) /** @type {HTMLInputElement} */ (racine.querySelector(`[data-cle="${cle}"]`)).value = "";
  /** @type {HTMLElement | null} */ (racine.querySelector(`[data-cle="${cles[0]}"]`))?.focus();
}

/* ---------- Démarrage ---------- */

for (const geste of ["pointerdown", "keydown"]) addEventListener(geste, () => { dernierGeste = Date.now(); });

// Un réglage encore en route serait perdu si la page se fermait maintenant.
addEventListener("beforeunload", (e) => { if (donnees.occupe) e.preventDefault(); });

// Suit l'heure tant que la page sert. Laissée seule, elle laisse la session expirer.
setInterval(() => {
  if (donnees.vue && !donnees.occupe && !document.hidden && Date.now() - dernierGeste < REPOS) void donnees.lire();
}, 60_000);

try {
  nomDns = (await demander("GET", "sante")).nom;
  document.title = nomDns;
} catch (e) {
  aviser(e instanceof Error ? e.message : String(e), true);
}
await donnees.lire();
if (donnees.vue && choisi === DIAGNOSTIC) diagnostic.ouvrir();
