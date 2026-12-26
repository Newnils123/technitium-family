import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { InputError } from "./errors.ts";

const DOMAIN = /^(?=.{2,253}$)[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)*$/;

/** Accepts "example.com", "*.example.com" or a pasted page address, and returns the domain. */
export function normalizeDomain(input: string): string {
  const host = input
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\*?\./, "")
    .replace(/\.$/, "");
  const domain = domainToASCII(host);
  if (!DOMAIN.test(domain) || isIP(domain)) throw new InputError("“{value}” is not a valid site name", { value: input.trim() });
  return domain;
}

/** Returns Technitium's notation (10.0.0.0/24 or [fd00::]/8). A single address targets a single device. */
export function normalizeNetwork(input: string): string {
  const m = /^\[?([0-9a-f:.]+)\]?(?:\/(\d{1,3}))?$/i.exec(input.trim());
  const address = m?.[1]?.toLowerCase() ?? "";
  const version = isIP(address);
  const length = version === 6 ? 128 : 32;
  const prefix = Number(m?.[2] ?? length);
  if (version === 0 || prefix > length) throw new InputError("“{value}” is not a valid address or range", { value: input.trim() });
  return version === 6 ? `[${address}]/${prefix}` : `${rangeStart(address, prefix)}/${prefix}`;
}

function rangeStart(address: string, prefix: number): string {
  const value = address.split(".").reduce((n, byte) => n * 256 + Number(byte), 0);
  const size = 2 ** (32 - prefix);
  const start = Math.floor(value / size) * size;
  return [24, 16, 8, 0].map((d) => Math.floor(start / 2 ** d) % 256).join(".");
}
