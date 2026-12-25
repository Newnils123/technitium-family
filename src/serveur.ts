import { readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { objet, texte } from "./configuration.ts";
import { CHEMIN_RELEVE, type Depannage } from "./depannage.ts";
import { normaliserDomaine } from "./domaines.ts";
import { ErreurSaisie } from "./erreurs.ts";
import * as m from "./modifications.ts";
import type { Moteur } from "./moteur.ts";
import type { Sessions } from "./sessions.ts";
import { RefusTechnitium, type Technitium } from "./technitium.ts";

// Le préfixe __Host- impose HTTPS et lie le témoin à ce seul nom de site.
const TEMOIN = "__Host-famille";
const TAILLE_MAX = 512 * 1024;
/** Un relevé regroupe 10 secondes de demandes DNS de toute la maison. */
const TAILLE_RELEVE = 16 * 1024 * 1024;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const PROTECTIONS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

type Modification = (t: m.Travail, corps: unknown, id: string) => void;

/** « MÉTHODE ressource », suivie de « /: » quand un identifiant est attendu. */
const MODIFICATIONS: Record<string, Modification> = {
  "POST autorisations": (t, corps) => m.autoriserSite(t, corps),
  "POST profils": (t, corps) => m.creerProfil(t, corps),
  "PUT profils/:": (t, corps, id) => m.modifierProfil(t, id, corps),
  "DELETE profils/:": (t, _, id) => m.supprimerProfil(t, id),
  "PUT modele/:": (t, corps, id) => m.appliquerModele(t, id, corps),
  "PUT profil-par-defaut/:": (t, _, id) => m.choisirProfilParDefaut(t, id),
  "POST applications": (t, corps) => m.creerApplication(t, corps),
  "PUT applications/:": (t, corps, id) => m.modifierApplication(t, id, corps),
  "DELETE applications/:": (t, _, id) => m.supprimerApplication(t, id),
  "POST horaires": (t, corps) => m.enregistrerHoraire(t, corps),
  "PUT horaires/:": (t, corps, id) => m.enregistrerHoraire(t, corps, id),
  "DELETE horaires/:": (t, _, id) => m.supprimerHoraire(t, id),
  "POST listes": (t, corps) => m.ajouterListe(t, corps),
  "DELETE listes": (t, corps) => m.supprimerListe(t, corps),
};

export interface Services {
  moteur: Moteur;
  sessions: Sessions;
  depannage: Depannage;
  nom: string;
}

export function creerServeur(services: Services, dossierPage: string): Server {
  const page = lirePage(dossierPage);
  return createServer((req, res) => {
    for (const [cle, valeur] of Object.entries(PROTECTIONS)) res.setHeader(cle, valeur);
    const chemin = (req.url ?? "/").split("?")[0] ?? "/";
    if (chemin.startsWith("/api/")) {
      repondre(services, req, res, chemin.slice(5)).catch((e: unknown) => echouer(res, e));
      return;
    }
    const fichier = page.get(chemin === "/" ? "/index.html" : chemin);
    if (!fichier || (req.method !== "GET" && req.method !== "HEAD")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": fichier.type, "Cache-Control": "no-cache" }).end(fichier.contenu);
  });
}

async function repondre({ moteur, sessions, depannage, nom }: Services, req: IncomingMessage, res: ServerResponse, chemin: string): Promise<void> {
  const [ressource = "", id] = chemin.split("/").map(decoder);
  const idSession = lireTemoin(req);

  if (req.method === "GET" && chemin === "sante") return envoyer(res, { nom });
  if (req.method !== "GET") verifierOrigine(req);

  if (req.method === "POST" && chemin === "connexion") {
    const o = objet(await lireCorps(req), "connexion");
    const code = typeof o["code"] === "string" && o["code"].trim() ? o["code"].trim() : undefined;
    if (typeof o["motDePasse"] !== "string") throw new ErreurSaisie("mot de passe attendu");
    const session = await sessions.ouvrir(texte(o["utilisateur"], "nom"), o["motDePasse"], code);
    await sessions.fermer(idSession);
    res.setHeader("Set-Cookie", `${TEMOIN}=${session}; Path=/; HttpOnly; Secure; SameSite=Strict`);
    return envoyer(res, {});
  }

  if (req.method === "POST" && chemin === CHEMIN_RELEVE) {
    // Technitium n'attend pas le tri : lire une liste peut prendre du temps.
    depannage.recevoir(req.headers.authorization, await lireCorps(req, TAILLE_RELEVE)).catch((e: unknown) => console.error(`Dépannage : ${String(e)}`));
    return envoyer(res, {});
  }

  const dns = sessions.trouver(idSession);
  if (!dns) throw new ErreurSaisie("Se connecter pour continuer.", 401);
  if (req.method === "POST" && chemin === "deconnexion") {
    await sessions.fermer(idSession);
    res.setHeader("Set-Cookie", `${TEMOIN}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
    return envoyer(res, {});
  }
  if (req.method === "GET" && chemin === "etat") return envoyer(res, await moteur.lire(dns));

  if (req.method === "POST" && chemin === "diagnostic") {
    const domaine = normaliserDomaine(texte(objet(await lireCorps(req), "demande")["domaine"], "site"));
    const [verdicts] = await moteur.expliquer(dns, [domaine]);
    return envoyer(res, { domaine, verdicts });
  }
  if (ressource === "depannage" && id === undefined) {
    if (req.method === "POST") {
      await exigerModification(dns);
      await depannage.demarrer(dns, texte(objet(await lireCorps(req), "demande")["profil"], "profil"));
    } else if (req.method === "DELETE") {
      await exigerModification(dns);
      await depannage.arreter();
    } else if (req.method !== "GET") throw new ErreurSaisie("Adresse inconnue.", 404);
    return envoyer(res, await lireDepannage(moteur, depannage, dns));
  }

  const changer = MODIFICATIONS[`${req.method} ${ressource}${id === undefined ? "" : "/:"}`];
  if (!changer) throw new ErreurSaisie("Adresse inconnue.", 404);
  await exigerModification(dns);
  const { version, valeur } = objet(await lireCorps(req), "demande");
  envoyer(res, await moteur.modifier(dns, texte(version, "version"), (t) => changer(t, valeur, id ?? "")));
}

async function exigerModification(dns: Technitium): Promise<void> {
  if (!(await dns.peutModifier())) throw new ErreurSaisie("Ce compte peut voir les réglages, pas les modifier.", 403);
}

/** Les refus en cours, chacun avec sa raison d'après les réglages du moment. */
async function lireDepannage(moteur: Moteur, depannage: Depannage, dns: Technitium): Promise<unknown> {
  const { disponible, enCours } = depannage;
  if (!enCours) return { disponible };
  const verdicts = await moteur.expliquerChaines(dns, enCours.refus.map((r) => [r.domaine, ...r.alias]), enCours.profil);
  return { disponible, enCours: { ...enCours, refus: enCours.refus.map((r, i) => ({ ...r, verdict: verdicts[i] })) } };
}

/** Refuse les demandes lancées par un autre site, en plus du témoin SameSite. */
function verifierOrigine(req: IncomingMessage): void {
  const site = req.headers["sec-fetch-site"];
  const json = req.headers["content-type"]?.startsWith("application/json");
  if ((site !== undefined && site !== "same-origin") || !json) throw new ErreurSaisie("Demande refusée.", 403);
}

async function lireCorps(req: IncomingMessage, maximum = TAILLE_MAX): Promise<unknown> {
  const morceaux: Buffer[] = [];
  let taille = 0;
  for await (const morceau of req as AsyncIterable<Buffer>) {
    taille += morceau.length;
    if (taille > maximum) throw new ErreurSaisie("Demande trop volumineuse.", 413);
    morceaux.push(morceau);
  }
  try {
    return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
  } catch {
    throw new ErreurSaisie("Demande illisible.");
  }
}

function decoder(morceau: string): string {
  try {
    return decodeURIComponent(morceau);
  } catch {
    throw new ErreurSaisie("Adresse illisible.");
  }
}

function lireTemoin(req: IncomingMessage): string | undefined {
  const paires = (req.headers.cookie ?? "").split(";").map((p) => p.trim().split("="));
  return paires.find(([cle]) => cle === TEMOIN)?.[1];
}

function envoyer(res: ServerResponse, valeur: unknown, code = 200): void {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(valeur));
}

function echouer(res: ServerResponse, e: unknown): void {
  if (e instanceof ErreurSaisie) return envoyer(res, { erreur: e.message }, e.code);
  if (e instanceof RefusTechnitium && e.statut === "invalid-token") return envoyer(res, { erreur: "La session a expiré." }, 401);
  const message = e instanceof Error ? e.message : String(e);
  console.error(`Erreur : ${message}`);
  envoyer(res, { erreur: e instanceof RefusTechnitium ? message : "Technitium ne répond pas. Vérifier qu'il est démarré." }, 502);
}

function lirePage(dossier: string): Map<string, { type: string; contenu: Buffer }> {
  return new Map(
    readdirSync(dossier).flatMap((f) => {
      const type = TYPES[extname(f)];
      return type ? [[`/${f}`, { type, contenu: readFileSync(join(dossier, f)) }] as const] : [];
    }),
  );
}
