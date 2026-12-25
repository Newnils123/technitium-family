// @ts-check
/** @import { Donnees, Profil, Application, Horaire } from "./donnees.js" */
import { accorder, aviser, dialoguer, el } from "./outils.js";
import { JOURS, quand } from "./temps.js";

/** @param {string} id @param {string} nom @param {Record<string, any>} [proprietes] @param {string} [aide] */
function champ(id, nom, proprietes = {}, aide) {
  const entree = /** @type {HTMLInputElement} */ (el("input", { id, ...proprietes }));
  return { entree, bloc: el("div", { class: "champ" }, el("label", { for: id }, nom), entree, aide && el("small", {}, aide)) };
}

/**
 * Cases à cocher. @param {string} nom @param {readonly (readonly [string, string])[]} choix valeur et texte
 * @param {Iterable<string>} coches @param {string} [classe] @param {boolean} [tout] propose de tout cocher d'un clic
 */
function cases(nom, choix, coches, classe = "cases", tout = false) {
  const depart = new Set(coches);
  const entrees = choix.map(([valeur]) => /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", value: valeur, checked: depart.has(valeur) })));
  const basculer = () => {
    const cocher = entrees.some((e) => !e.checked);
    for (const e of entrees) e.checked = cocher;
  };
  return {
    bloc: el("fieldset", { class: classe }, el("legend", {}, nom, tout && el("button", { type: "button", class: "lien", "aria-label": `Tout cocher ou décocher : ${nom}`, onclick: basculer }, "Tout")), choix.map(([, texte], i) => el("label", { class: "case" }, entrees[i], el("span", {}, texte)))),
    lire: () => entrees.filter((e) => e.checked).map((e) => e.value),
  };
}

/** @param {string} titre @param {string} texte @param {string} action @param {() => Promise<boolean>} faire */
export function confirmer(titre, texte, action, faire) {
  dialoguer({ titre, corps: [el("p", {}, texte)], action, danger: action.startsWith("Supprimer"), valider: faire });
}

/** @param {Donnees} donnees @param {(nom: string) => void} choisir */
export function dialogueNouveauProfil(donnees, choisir) {
  const nom = champ("p-nom", "Nom", { required: true, maxlength: 50, autocomplete: "off" });
  const depart = /** @type {HTMLSelectElement} */ (
    el(
      "select",
      { id: "p-depart" },
      el("optgroup", { label: "Modèles" }, donnees.vue?.modeles.map((m) => el("option", { value: `modele ${m.cle}` }, m.nom))),
      el("optgroup", { label: "Autres" }, el("option", { value: "" }, "Profil vide"), donnees.vue?.profils.map((p) => el("option", { value: `copie ${p.nom}` }, `Copie de ${p.nom}`))),
    )
  );
  const aide = el("small", {});
  const expliquer = () => {
    const [sorte, ...reste] = depart.value.split(" ");
    const modele = donnees.vue?.modeles.find((m) => m.cle === reste.join(" "));
    aide.textContent = sorte === "modele" ? (modele?.description ?? "") : sorte === "copie" ? "Reprend listes, applications et sites, sans les appareils." : "Rien n'est bloqué au départ.";
  };
  depart.addEventListener("change", expliquer);
  depart.value = "modele famille";
  expliquer();
  dialoguer({
    titre: "Nouveau profil",
    corps: [nom.bloc, el("div", { class: "champ" }, el("label", { for: "p-depart" }, "Point de départ"), depart, aide)],
    action: "Créer le profil",
    valider: async () => {
      const valeur = nom.entree.value.trim();
      const [sorte, ...reste] = depart.value.split(" ");
      const fait = await donnees.modifier("POST", "profils", { nom: valeur, ...(sorte ? { [sorte]: reste.join(" ") } : {}) }, "Profil créé");
      if (fait) choisir(valeur);
      return fait;
    },
  });
}

/** @param {Donnees} donnees @param {Profil} p @param {string | undefined} actuel */
export function dialogueModele(donnees, p, actuel) {
  const vue = donnees.vue;
  if (!vue) return;
  const choix = vue.modeles.map((m) => /** @type {HTMLInputElement} */ (el("input", { type: "radio", name: "modele", value: m.cle, required: true, checked: m.cle === actuel })));
  dialoguer({
    titre: `Modèle pour « ${p.nom} »`,
    corps: [
      el("p", { class: "aide" }, "Remplace les listes et les applications bloquées. Les appareils, horaires et sites ne changent pas."),
      el(
        "div",
        { class: "modeles", role: "radiogroup", "aria-label": "Modèle" },
        vue.modeles.map((m, i) =>
          el(
            "label",
            { class: "modele" },
            choix[i],
            el(
              "span",
              {},
              el("strong", {}, m.nom),
              el("span", {}, m.description),
              el("small", {}, `Listes : ${m.listes.map((u) => vue.listes.find((l) => l.url === u)?.nom).join(", ")}.${m.categories.length > 0 ? ` Applications : ${m.categories.join(", ")}.` : ""}`),
            ),
          ),
        ),
      ),
    ],
    action: "Appliquer le modèle",
    valider: () => donnees.modifier("PUT", `modele/${encodeURIComponent(p.nom)}`, { modele: choix.find((c) => c.checked)?.value }, "Modèle appliqué"),
  });
}

/** @param {Donnees} donnees @param {Profil} p @param {(nom: string) => void} choisir */
export function dialogueRenommer(donnees, p, choisir) {
  const nom = champ("p-nom", "Nom", { required: true, maxlength: 50, value: p.nom, autocomplete: "off" });
  dialoguer({
    titre: `Renommer « ${p.nom} »`,
    corps: [nom.bloc],
    action: "Renommer",
    valider: async () => {
      const valeur = nom.entree.value.trim();
      const envoi = () => ({ ...donnees.vue?.profils.find((x) => x.nom === p.nom), nom: valeur });
      const fait = await donnees.modifier("PUT", `profils/${encodeURIComponent(p.nom)}`, envoi, "Profil renommé");
      if (fait) choisir(valeur);
      return fait;
    },
  });
}

/** @param {Donnees} donnees @param {Application | undefined} a @param {string} profil */
export function dialogueApplication(donnees, a, profil) {
  const vue = donnees.vue;
  if (!vue) return;
  const duCatalogue = (a?.catalogue.length ?? 0) > 0;
  const nom = champ("a-nom", "Nom", { required: true, maxlength: 50, value: a?.nom ?? "", autocomplete: "off" });
  const ajouts = /** @type {HTMLTextAreaElement} */ (el("textarea", { id: "a-sites", rows: 6, spellcheck: "false", autocapitalize: "none", placeholder: "exemple.com" }));
  ajouts.value = a?.ajouts.join("\n") ?? "";
  const profils = cases(
    "Bloquer tout le temps pour",
    vue.profils.map((p) => /** @type {const} */ ([p.nom, p.nom])),
    a ? vue.profils.filter((p) => p.applications.includes(a.id)).map((p) => p.nom) : [profil],
  );
  dialoguer({
    titre: a?.nom ?? "Nouveau groupe de sites",
    corps: [
      ...(duCatalogue ? [] : [nom.bloc]),
      profils.bloc,
      el("div", { class: "champ" }, el("label", { for: "a-sites" }, duCatalogue ? "Sites en plus" : "Sites"), ajouts, el("small", {}, "Un par ligne. Les sous-domaines sont compris.")),
      ...(a && duCatalogue
        ? [el("details", {}, el("summary", {}, `${accorder(a.catalogue.length, "site", "sites")} du catalogue public, mis à jour chaque semaine`), el("p", { class: "domaines" }, a.catalogue.join("\n")))]
        : []),
    ],
    action: a ? "Enregistrer" : "Créer le groupe",
    valider: () => {
      const valeur = { nom: nom.entree.value, ajouts: ajouts.value.split(/[\s,;]+/).filter(Boolean), profils: profils.lire() };
      return donnees.modifier(a ? "PUT" : "POST", a ? `applications/${a.id}` : "applications", valeur, a ? "Enregistré" : "Groupe créé");
    },
    supprimer:
      a && !duCatalogue
        ? { texte: "Supprimer le groupe", faire: () => confirmer(`Supprimer « ${a.nom} » ?`, "Ses sites ne seront plus bloqués par ce groupe.", "Supprimer le groupe", () => donnees.modifier("DELETE", `applications/${a.id}`, null, "Groupe supprimé")) }
        : undefined,
  });
}

/** @param {Donnees} donnees @param {Horaire | undefined} h @param {string} profil */
export function dialogueHoraire(donnees, h, profil) {
  const vue = donnees.vue;
  if (!vue) return;
  const nom = champ("h-nom", "Nom", { required: true, maxlength: 50, value: h?.nom ?? "", placeholder: "Nuits d'école", autocomplete: "off" });
  const debut = champ("h-debut", "Début", { type: "time", required: true, value: h?.debut ?? "21:00" });
  const fin = champ("h-fin", "Fin", { type: "time", required: true, value: h?.fin ?? "07:00" });
  const jours = cases("Jours où la plage commence", JOURS.map(([j, texte]) => /** @type {const} */ ([String(j), texte])), h && h.jours.length > 0 ? h.jours.map(String) : JOURS.map(([j]) => String(j)), "cases jours");
  const profils = cases("Pour", vue.profils.map((p) => /** @type {const} */ ([p.nom, p.nom])), h?.profils ?? [profil]);
  const groupes = [...Map.groupBy(vue.applications, (a) => a.categorie)].map(([categorie, apps]) => cases(categorie, apps.map((a) => /** @type {const} */ ([a.id, a.nom])), h?.applications ?? [], "cases", true));
  const resume = el("p", { class: "resume", role: "status" });
  const lireJours = () => jours.lire().map(Number);
  const actualiser = () => {
    const j = lireJours();
    resume.textContent = j.length === 0 ? "Choisir au moins un jour." : debut.entree.value && fin.entree.value ? `${quand({ jours: j, debut: debut.entree.value, fin: fin.entree.value })}.` : "";
  };
  for (const e of [debut.bloc, fin.bloc, jours.bloc]) e.addEventListener("input", actualiser);
  actualiser();
  dialoguer({
    titre: h ? "Modifier l'horaire" : "Nouvel horaire",
    corps: [nom.bloc, profils.bloc, jours.bloc, el("div", { class: "heures" }, debut.bloc, fin.bloc), resume, el("h3", {}, "Applications bloquées pendant la plage"), el("div", { class: "groupes" }, ...groupes.map((g) => g.bloc))],
    action: h ? "Enregistrer" : "Créer l'horaire",
    valider: async () => {
      const j = lireJours();
      if (j.length === 0) {
        aviser("Choisir au moins un jour.", true);
        return false;
      }
      const valeur = {
        nom: nom.entree.value, actif: h?.actif ?? true, profils: profils.lire(), applications: groupes.flatMap((g) => g.lire()),
        jours: j.length === 7 ? [] : j, debut: debut.entree.value, fin: fin.entree.value,
      };
      return donnees.modifier(h ? "PUT" : "POST", h ? `horaires/${h.id}` : "horaires", valeur, h ? "Enregistré" : "Horaire créé et actif");
    },
    supprimer: h && { texte: "Supprimer l'horaire", faire: () => confirmer(`Supprimer « ${h.nom} » ?`, "Pour l'arrêter un moment seulement, le mettre en pause.", "Supprimer l'horaire", () => donnees.modifier("DELETE", `horaires/${h.id}`, null, "Horaire supprimé")) },
  });
}

/** @param {Donnees} donnees */
export function dialogueListe(donnees) {
  const nom = champ("l-nom", "Nom", { required: true, maxlength: 50, autocomplete: "off" });
  const url = champ("l-url", "Adresse", { type: "url", required: true, pattern: "https://.*", placeholder: "https://", autocomplete: "off" });
  const format = /** @type {HTMLSelectElement} */ (el("select", { id: "l-format" }, el("option", { value: "adblock" }, "AdBlock (||exemple.com^)"), el("option", { value: "domaines" }, "Un site par ligne, ou fichier hosts")));
  dialoguer({
    titre: "Ajouter une liste",
    corps: [nom.bloc, url.bloc, el("div", { class: "champ" }, el("label", { for: "l-format" }, "Format"), format), el("p", { class: "aide" }, "Elle rejoint le catalogue. L'activer ensuite dans chaque profil voulu.")],
    action: "Ajouter la liste",
    valider: () => donnees.modifier("POST", "listes", { nom: nom.entree.value, url: url.entree.value, format: format.value }, "Liste ajoutée au catalogue"),
  });
}
