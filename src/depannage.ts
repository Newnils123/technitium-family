import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { ErreurSaisie } from "./erreurs.ts";
import type { Moteur } from "./moteur.ts";
import { profilDe } from "./reseaux.ts";
import { Technitium } from "./technitium.ts";

const EXPORT = "Log Exporter";
const DUREE = 5 * 60_000;
const MINUTE = 60_000;
/** Au-delà, l'appareil fait trop de bruit pour que la suite aide. */
const REFUS_MAX = 300;

export const CHEMIN_RELEVE = "releve";

export interface Refus {
  domaine: string;
  /** Alias DNS derrière ce nom, dans l'ordre. */
  alias: string[];
  /** Vrai si Technitium l'a refusé malgré la levée du filtrage. */
  refuse: boolean;
  appareil: string;
  nombre: number;
  dernier: number;
}

interface Seance {
  profil: string;
  carte: Record<string, string>;
  secret: Buffer;
  debut: number;
  fin: number;
  refus: Map<string, Refus>;
  minuterie: NodeJS.Timeout;
  dns: Technitium;
}

interface ConfigurationExport {
  http?: { endpoint?: string; headers?: Record<string, string>; enabled?: boolean };
  [cle: string]: unknown;
}

type Filtrage = Pick<Moteur, "lever" | "retablir" | "expliquerChaines">;

/**
 * Lève pendant 5 minutes le filtrage d'un profil et montre ce qu'il aurait bloqué, pour voir aussi les
 * sites demandés après le premier refus. Technitium envoie ses requêtes ici par son application
 * « Log Exporter ». Seuls les sites qui seraient bloqués restent en mémoire, jusqu'à la fin : rien n'est
 * écrit, et les demandes des autres profils sont jetées dès leur arrivée.
 */
export class Depannage {
  readonly #urlTechnitium: string;
  readonly #cheminJeton: string;
  readonly #reception: string | undefined;
  readonly #filtrage: Filtrage;
  #seance: Seance | undefined;

  /** @param adressePage adresse de cette page vue par Technitium ; sans elle, le dépannage est indisponible. */
  constructor(filtrage: Filtrage, urlTechnitium: string, cheminJeton: string, adressePage: string | undefined) {
    this.#filtrage = filtrage;
    this.#urlTechnitium = urlTechnitium;
    this.#cheminJeton = cheminJeton;
    this.#reception = adressePage && `${adressePage.replace(/\/+$/, "")}/api/${CHEMIN_RELEVE}`;
  }

  /** Coupe l'envoi laissé actif par un arrêt brutal, au démarrage puis chaque minute. */
  surveiller(): void {
    const verifier = (): void => void this.#couperEnvoiOublie().catch((e: unknown) => console.error(`Dépannage : ${String(e)}`));
    verifier();
    setInterval(verifier, MINUTE);
  }

  get disponible(): boolean {
    return this.#reception !== undefined;
  }

  get enCours(): { profil: string; reste: number; refus: Refus[] } | undefined {
    const s = this.#seance;
    if (!s) return undefined;
    return { profil: s.profil, reste: Math.max(0, s.fin - Date.now()), refus: [...s.refus.values()].sort((a, b) => b.dernier - a.dernier) };
  }

  async demarrer(dns: Technitium, profil: string): Promise<void> {
    if (!this.#reception) throw new ErreurSaisie("Le dépannage en direct demande la variable ADRESSE_PAGE.", 503);
    // Sans ce compte, une panne laisserait le filtrage levé.
    if (!this.#accesHoraires()) throw new ErreurSaisie("Lancer d'abord « famille preparer » : son compte rétablit le filtrage après une panne.", 503);
    const secret = randomBytes(32).toString("base64url");
    const debut = Date.now();
    await this.#regler(dns, secret);
    let carte: Record<string, string>;
    try {
      carte = await this.#filtrage.lever(dns, profil, debut + DUREE);
    } catch (e) {
      await this.arreter();
      throw e;
    }
    this.#oublier();
    const minuterie = setTimeout(() => void this.arreter().catch((e: unknown) => console.error(`Dépannage : ${String(e)}`)), DUREE).unref();
    this.#seance = { profil, carte, secret: Buffer.from(secret), debut, fin: debut + DUREE, refus: new Map(), minuterie, dns };
  }

  async arreter(): Promise<void> {
    const dns = this.#seance?.dns;
    this.#oublier();
    // Le compte des horaires reste valable si la personne s'est déconnectée entre-temps.
    const acces = this.#accesHoraires() ?? dns;
    if (!acces) return;
    try {
      await this.#filtrage.retablir(acces);
    } finally {
      await this.#regler(acces, undefined);
    }
  }

  /** Demandes DNS envoyées par Technitium. Refuse aussitôt un envoi sans le bon secret ; le tri suit. */
  recevoir(autorisation: string | undefined, corps: unknown): Promise<void> {
    const s = this.#seance;
    const recu = Buffer.from(autorisation?.replace(/^Bearer /, "") ?? "");
    if (!s || recu.length !== s.secret.length || !timingSafeEqual(recu, s.secret)) throw new ErreurSaisie("Demande refusée.", 403);
    if (!Array.isArray(corps)) throw new ErreurSaisie("relevé : liste attendue");
    return this.#trier(s, corps);
  }

  /** Ne garde que ce que le profil bloque en temps normal, ou que Technitium a refusé. */
  async #trier(s: Seance, lignes: unknown[]): Promise<void> {
    // Technitium peut encore envoyer la fin d'une séance précédente.
    const demandes = lignes.map(lireDemande).filter((d) => d !== undefined && d.quand >= s.debut && profilDe(d.appareil, s.carte) === s.profil) as Demande[];
    if (demandes.length === 0) return;
    const verdicts = await this.#filtrage.expliquerChaines(this.#accesHoraires() ?? s.dns, demandes.map((d) => [d.domaine, ...d.alias]), s.profil);
    if (this.#seance !== s) return;
    demandes.forEach(({ domaine, alias, appareil, quand, refuse }, i) => {
      const cle = `${appareil} ${domaine}`;
      const connu = s.refus.get(cle);
      if (!connu && ((!refuse && verdicts[i]?.etat !== "bloque") || s.refus.size >= REFUS_MAX)) return;
      s.refus.set(cle, {
        domaine,
        appareil,
        alias: alias.length > 0 ? alias : (connu?.alias ?? []),
        refuse: quand >= (connu?.dernier ?? 0) ? refuse : connu?.refuse === true,
        nombre: (connu?.nombre ?? 0) + 1,
        dernier: Math.max(quand, connu?.dernier ?? 0),
      });
    });
  }

  #oublier(): void {
    if (this.#seance) clearTimeout(this.#seance.minuterie);
    this.#seance = undefined;
  }

  #accesHoraires(): Technitium | undefined {
    return existsSync(this.#cheminJeton) ? new Technitium(this.#urlTechnitium, readFileSync(this.#cheminJeton, "utf8").trim()) : undefined;
  }

  async #couperEnvoiOublie(): Promise<void> {
    if (!this.#reception || this.#seance) return;
    const dns = this.#accesHoraires();
    if (dns && (await exportInstalle(dns))) await this.#regler(dns, undefined);
  }

  /** Active l'envoi avec ce secret, ou le coupe. Les autres réglages de Log Exporter ne changent pas. */
  async #regler(dns: Technitium, secret: string | undefined): Promise<void> {
    if (!(await exportInstalle(dns))) throw new ErreurSaisie(`Installer d'abord l'application « ${EXPORT} » dans Technitium.`, 503);
    const { config } = await dns.appeler<{ config: string | null }>("apps/config/get", { name: EXPORT });
    const actuelle = JSON.parse(config ?? "{}") as ConfigurationExport;
    const aNous = actuelle.http?.endpoint === this.#reception;
    if (actuelle.http?.enabled && !aNous) {
      if (secret === undefined) return;
      throw new ErreurSaisie(`« ${EXPORT} » envoie déjà ses données ailleurs : dépannage impossible.`, 409);
    }
    // Un essai démarré pendant cette lecture garde son envoi.
    if (secret === undefined && (!actuelle.http?.enabled || this.#seance)) return;
    const http = { endpoint: this.#reception, headers: secret === undefined ? {} : { Authorization: `Bearer ${secret}` }, enabled: secret !== undefined };
    await dns.appeler("apps/config/set", { name: EXPORT, config: JSON.stringify({ ...actuelle, http }, null, 2) });
  }
}

async function exportInstalle(dns: Technitium): Promise<boolean> {
  const { apps } = await dns.appeler<{ apps: { name: string }[] }>("apps/list");
  return apps.some((a) => a.name === EXPORT);
}

interface Demande {
  domaine: string;
  alias: string[];
  appareil: string;
  quand: number;
  refuse: boolean;
}

/** Une ligne de Log Exporter contient la demande en JSON dans « MessageTemplate ». */
function lireDemande(ligne: unknown): Demande | undefined {
  try {
    const d = JSON.parse((ligne as { MessageTemplate: string }).MessageTemplate) as {
      timestamp?: string;
      responseType?: string;
      clientIp?: string;
      question?: { questionName?: string };
      answers?: { recordType?: string; recordData?: string }[];
    };
    const nom = (n: string | undefined): string => n?.toLowerCase().replace(/\.$/, "") ?? "";
    const domaine = nom(d.question?.questionName);
    if (!domaine || !d.clientIp) return undefined;
    const alias = (d.answers ?? []).filter((a) => a.recordType === "CNAME").map((a) => nom(a.recordData)).filter(Boolean);
    return { domaine, alias, appareil: d.clientIp, quand: Date.parse(d.timestamp ?? "") || 0, refuse: d.responseType === "Blocked" };
  } catch {
    return undefined;
  }
}
