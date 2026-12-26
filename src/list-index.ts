import type { List } from "./lists.ts";

const VALIDITY = 24 * 60 * 60_000;
const RETRY = 60_000;
const DOMAIN = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/;
const RULE = /^([^\^/$*]+)(?:\^(\$.*)?)?$/;
const NULL_ADDRESS = /^(?:0\.0\.0\.0|127\.0\.0\.1|::1?)\s+/;

/** Domains of a list, reduced to sorted fingerprints: a million domains fit in 8 MB. */
export interface ListIndex {
  blocked: Float64Array;
  allowed: Float64Array;
}

/** The domain and all its parents: "a.b.com" gives a.b.com, b.com and com. */
export function parents(domain: string): string[] {
  const parts = domain.split(".");
  return parts.map((_, i) => parts.slice(i).join("."));
}

export function indexList(content: string, format: List["format"]): ListIndex {
  const blocked: number[] = [];
  const allowed: number[] = [];
  for (const raw of content.split("\n")) {
    const line = raw.trim().toLowerCase();
    if (format === "adblock") {
      const exception = line.startsWith("@@||");
      if (!exception && !line.startsWith("||")) continue;
      const [, domain, options] = RULE.exec(line.slice(exception ? 4 : 2)) ?? [];
      // Like Technitium: a rule with options only counts if it targets the whole page.
      if (domain && DOMAIN.test(domain) && (!options || /doc|all/.test(options))) (exception ? allowed : blocked).push(fingerprint(domain));
    } else {
      const domain = line.replace(/#.*$/, "").replace(NULL_ADDRESS, "").replace(/^\*\./, "").trim();
      if (DOMAIN.test(domain)) blocked.push(fingerprint(domain));
    }
  }
  return { blocked: Float64Array.from(blocked).sort(), allowed: Float64Array.from(allowed).sort() };
}

/** First domain found, from the most precise to the widest. */
export function search(index: Float64Array, domains: string[]): string | undefined {
  return domains.find((d) => contains(index, fingerprint(d)));
}

/** Keeps the lists already read. An unreachable list is `undefined`: the diagnosis reports it. */
export class ListIndexes {
  readonly #known = new Map<string, { index: Promise<ListIndex | undefined>; end: number }>();

  async read(lists: Pick<List, "url" | "format">[]): Promise<Map<string, ListIndex | undefined>> {
    return new Map(await Promise.all(lists.map(async (l) => [l.url, await this.#one(l)] as const)));
  }

  #one(l: Pick<List, "url" | "format">): Promise<ListIndex | undefined> {
    const known = this.#known.get(l.url);
    if (known && known.end > Date.now()) return known.index;
    const entry = { index: download(l), end: Date.now() + VALIDITY };
    this.#known.set(l.url, entry);
    void entry.index.then((i) => { if (!i) entry.end = Date.now() + RETRY; });
    return entry.index;
  }
}

async function download(l: Pick<List, "url" | "format">): Promise<ListIndex | undefined> {
  try {
    const response = await fetch(l.url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    return indexList(await response.text(), l.format);
  } catch (e) {
    console.error(`List unreadable for the diagnosis, ${l.url}: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

/** cyrb53: 53 bits, the exact precision of a JavaScript number. */
function fingerprint(text: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

function contains(sorted: Float64Array, value: number): boolean {
  let start = 0;
  let end = sorted.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if ((sorted[middle] ?? 0) < value) start = middle + 1;
    else end = middle;
  }
  return sorted[start] === value;
}
