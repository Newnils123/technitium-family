import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { ErreurSaisie } from "./erreurs.ts";
import { lireBlocage } from "./profils.ts";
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

/**
 * Montre pendant 5 minutes les domaines refusés aux appareils d'un profil. Technitium les envoie ici
 * par son application « Log Exporter ». Tout reste en mémoire et disparaît à la fin : rien n'est écrit,
 * et les demandes des autres profils sont jetées dès leur arrivée.
 */
export class Depannage {
  readonly #urlTechnitium: string;
  readonly #cheminJeton: string;
  readonly #reception: string | undefined;
  #seance: Seance | undefined;

  /** @param adressePage adresse de cette page vue par Technitium ; sans elle, le dépannage est indisponible. */
  constructor(urlTechnitium: string, cheminJeton: string, adressePage: string | undefined) {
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
    const { groups, networkGroupMap } = await lireBlocage(dns);
    if (!groups.some((g) => g.name === profil)) throw new ErreurSaisie(`le profil « ${profil} » n'existe plus`, 404);
    const secret = randomBytes(32).toString("base64url");
    await this.#regler(dns, secret);
    this.#oublier();
    const debut = Date.now();
    const minuterie = setTimeout(() => void this.arreter().catch((e: unknown) => console.error(`Dépannage : ${String(e)}`)), DUREE);
    this.#seance = { profil, carte: networkGroupMap, secret: Buffer.from(secret), debut, fin: debut + DUREE, refus: new Map(), minuterie, dns };
  }

  async arreter(): Promise<void> {
    const dns = this.#seance?.dns;
    this.#oublier();
    // Le compte des horaires reste valable si la personne s'est déconnectée entre-temps.
    const acces = this.#accesHoraires() ?? dns;
    if (acces) await this.#regler(acces, undefined);
  }

  /** Demandes DNS envoyées par Technitium. */
  recevoir(autorisation: string | undefined, corps: unknown): void {
    const s = this.#seance;
    const recu = Buffer.from(autorisation?.replace(/^Bearer /, "") ?? "");
    if (!s || recu.length !== s.secret.length || !timingSafeEqual(recu, s.secret)) throw new ErreurSaisie("Demande refusée.", 403);
    if (!Array.isArray(corps)) throw new ErreurSaisie("relevé : liste attendue");
    for (const ligne of corps) {
      const { domaine, appareil, quand = 0 } = lireRefus(ligne) ?? {};
      // Technitium peut encore envoyer la fin d'une séance précédente.
      if (!domaine || !appareil || quand < s.debut || profilDe(appareil, s.carte) !== s.profil) continue;
      const cle = `${appareil} ${domaine}`;
      const connu = s.refus.get(cle);
      if (!connu && s.refus.size >= REFUS_MAX) continue;
      s.refus.set(cle, { domaine, appareil, nombre: (connu?.nombre ?? 0) + 1, dernier: Math.max(quand, connu?.dernier ?? 0) });
    }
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

/** Une ligne de Log Exporter contient la demande en JSON dans « MessageTemplate ». Seuls les refus comptent. */
function lireRefus(ligne: unknown): { domaine: string; appareil: string; quand: number } | undefined {
  try {
    const d = JSON.parse((ligne as { MessageTemplate: string }).MessageTemplate) as { timestamp?: string; responseType?: string; clientIp?: string; question?: { questionName?: string } };
    const domaine = d.question?.questionName?.toLowerCase().replace(/\.$/, "");
    return d.responseType === "Blocked" && domaine && d.clientIp ? { domaine, appareil: d.clientIp, quand: Date.parse(d.timestamp ?? "") || 0 } : undefined;
  } catch {
    return undefined;
  }
}
