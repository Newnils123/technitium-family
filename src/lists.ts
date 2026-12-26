import { readFileSync } from "node:fs";

export interface List {
  /** Short reference, for the lists of the catalog in the image. */
  key?: string;
  name: string;
  category?: string;
  description?: string;
  url: string;
  /** adblock: "||example.com^"; domains: one site per line, or a hosts file. */
  format: "adblock" | "domains";
}

/** Field of Technitium's configuration for each format. */
export const FIELD = { adblock: "adblockListUrls", domains: "blockListUrls" } as const;

export function loadLists(path: string): List[] {
  return JSON.parse(readFileSync(path, "utf8")) as List[];
}

/** Starting point of a profile: lists and application categories, nothing personal. */
export interface Template {
  key: string;
  name: string;
  description: string;
  lists: string[];
  /** Application categories blocked as a whole. */
  categories: string[];
}

/** Replaces list references with their addresses. An unknown reference is a mistake in the catalog. */
export function loadTemplates(path: string, lists: List[]): Template[] {
  const addresses = new Map(lists.map((l) => [l.key, l.url]));
  return (JSON.parse(readFileSync(path, "utf8")) as Template[]).map((t) => ({
    ...t,
    lists: t.lists.map((key) => {
      const url = addresses.get(key);
      if (!url) throw new Error(`template "${t.name}": unknown list "${key}"`);
      return url;
    }),
  }));
}

/** Readable name for a list found in Technitium but not in the catalog. */
export function defaultName(url: string): string {
  const { hostname, pathname } = new URL(url);
  const parts = pathname.split("/").filter(Boolean);
  // On GitHub, the author is at the start of the path, not in the site name.
  const author = hostname === "raw.githubusercontent.com" ? parts.shift() : hostname;
  const file = parts.slice(-2).join("/").replace(/\.txt$/, "");
  return file ? `${author}, ${file}` : hostname;
}
