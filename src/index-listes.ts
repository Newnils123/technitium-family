import type { Liste } from "./listes.ts";

const VALIDITE = 24 * 60 * 60_000;
const NOUVEL_ESSAI = 60_000;
const DOMAINE = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/;
const REGLE = /^([^\^/$*]+)(?:\^(\$.*)?)?$/;
const ADRESSE_NULLE = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?)\s+/;

/** Domaines d'une liste, réduits à des empreintes triées : un million de domaines tient dans 8 Mo. */
export interface IndexListe {
  bloques: Float64Array;
  autorises: Float64Array;
}

/** Le domaine et tous ses parents : « a.b.com » donne a.b.com, b.com et com. */
export function parents(domaine: string): string[] {
  const morceaux = domaine.split(".");
  return morceaux.map((_, i) => morceaux.slice(i).join("."));
}

export function indexer(contenu: string, format: Liste["format"]): IndexListe {
  const bloques: number[] = [];
  const autorises: number[] = [];
  for (const brute of contenu.split("\n")) {
    const ligne = brute.trim().toLowerCase();
    if (format === "adblock") {
      const exception = ligne.startsWith("@@||");
      if (!exception && !ligne.startsWith("||")) continue;
      const [, domaine, options] = REGLE.exec(ligne.slice(exception ? 4 : 2)) ?? [];
      // Comme Technitium : une règle avec options ne compte que si elle vise la page entière.
      if (domaine && DOMAINE.test(domaine) && (!options || /doc|all/.test(options))) (exception ? autorises : bloques).push(empreinte(domaine));
    } else {
      const domaine = ligne.replace(/#.*$/, "").replace(ADRESSE_NULLE, "").replace(/^\*\./, "").trim();
      if (DOMAINE.test(domaine)) bloques.push(empreinte(domaine));
    }
  }
  return { bloques: Float64Array.from(bloques).sort(), autorises: Float64Array.from(autorises).sort() };
}

/** Premier domaine trouvé, du plus précis au plus large. */
export function chercher(index: Float64Array, domaines: string[]): string | undefined {
  return domaines.find((d) => contient(index, empreinte(d)));
}

/** Garde les listes déjà lues. Une liste injoignable vaut `undefined` : le diagnostic le signale. */
export class IndexListes {
  readonly #connues = new Map<string, { index: Promise<IndexListe | undefined>; fin: number }>();

  async lire(listes: Pick<Liste, "url" | "format">[]): Promise<Map<string, IndexListe | undefined>> {
    return new Map(await Promise.all(listes.map(async (l) => [l.url, await this.#une(l)] as const)));
  }

  #une(l: Pick<Liste, "url" | "format">): Promise<IndexListe | undefined> {
    const connue = this.#connues.get(l.url);
    if (connue && connue.fin > Date.now()) return connue.index;
    const entree = { index: telecharger(l), fin: Date.now() + VALIDITE };
    this.#connues.set(l.url, entree);
    void entree.index.then((i) => { if (!i) entree.fin = Date.now() + NOUVEL_ESSAI; });
    return entree.index;
  }
}

async function telecharger(l: Pick<Liste, "url" | "format">): Promise<IndexListe | undefined> {
  try {
    const reponse = await fetch(l.url, { signal: AbortSignal.timeout(20_000) });
    if (!reponse.ok) throw new Error(`réponse ${reponse.status}`);
    return indexer(await reponse.text(), l.format);
  } catch (e) {
    console.error(`Liste illisible pour le diagnostic, ${l.url} : ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

/** cyrb53 : 53 bits, soit la précision exacte d'un nombre JavaScript. */
function empreinte(texte: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < texte.length; i++) {
    const c = texte.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

function contient(trie: Float64Array, valeur: number): boolean {
  let debut = 0;
  let fin = trie.length;
  while (debut < fin) {
    const milieu = (debut + fin) >>> 1;
    if ((trie[milieu] ?? 0) < valeur) debut = milieu + 1;
    else fin = milieu;
  }
  return trie[debut] === valeur;
}
