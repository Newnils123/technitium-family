import { BlockList, isIP } from "node:net";

/** The profile of a device according to Technitium: the most precise range wins. */
export function profileOf(address: string, map: Record<string, string>): string | undefined {
  const bare = address.replace(/^::ffff:(?=\d+\.)/i, "");
  const version = isIP(bare);
  if (version === 0) return undefined;
  let best: { profile: string; prefix: number } | undefined;
  for (const [network, profile] of Object.entries(map)) {
    const [base = "", length = version === 6 ? "128" : "32"] = network.replace(/[[\]]/g, "").split("/");
    const prefix = Number(length);
    if (isIP(base) !== version || (best && best.prefix >= prefix)) continue;
    const range = new BlockList();
    const type = version === 6 ? "ipv6" : "ipv4";
    range.addSubnet(base, prefix, type);
    if (range.check(bare, type)) best = { profile, prefix };
  }
  return best?.profile;
}

interface Range {
  version: number;
  base: bigint;
  prefix: number;
  included: boolean;
}

/**
 * The ranges that cover exactly the devices of the given profiles. Technitium's Split Horizon app has no
 * "everyone except" rule, so a more precise range of another profile is cut out of the wider one.
 */
export function rangesOf(profiles: string[], map: Record<string, string>): string[] {
  const all = Object.entries(map).map(([network, profile]) => parse(network, profiles.includes(profile)));
  const cut = (r: Range): Range[] => {
    const inside = all.filter((o) => o.version === r.version && o.prefix > r.prefix && startOf(o.base, r) === r.base);
    // A narrower range decides for itself: this one only keeps what no other range covers.
    if (inside.length === 0) return [r];
    const prefix = r.prefix + 1;
    const half = 1n << BigInt(bits(r) - prefix);
    return [r.base, r.base + half].flatMap((base) => (inside.some((o) => o.prefix === prefix && o.base === base) ? [] : cut({ ...r, base, prefix })));
  };
  const ranges = all.filter((r) => r.included).flatMap(cut).map(write);
  return [...new Set(ranges)].sort();
}

const bits = (r: Pick<Range, "version">): number => (r.version === 6 ? 128 : 32);

function startOf(address: bigint, r: Pick<Range, "version" | "prefix">): bigint {
  const rest = BigInt(bits(r) - r.prefix);
  return (address >> rest) << rest;
}

function parse(network: string, included: boolean): Range {
  const [address = "", length] = network.replace(/[[\]]/g, "").split("/");
  const version = isIP(address);
  const prefix = Number(length ?? (version === 6 ? 128 : 32));
  return { version, prefix, included, base: startOf(version === 6 ? readV6(address) : address.split(".").reduce((n, b) => n * 256n + BigInt(b), 0n), { version, prefix }) };
}

function readV6(address: string): bigint {
  // URL writes any IPv6 address in hexadecimal, even one that ends like an IPv4 address.
  const plain = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head = "", tail] = plain.split("::");
  const groups = (part: string): string[] => part.split(":").filter(Boolean);
  const end = groups(tail ?? "");
  const start = groups(head);
  const all = [...start, ...Array<string>(8 - start.length - end.length).fill("0"), ...end];
  return all.reduce((n, g) => (n << 16n) + BigInt(`0x${g}`), 0n);
}

function write({ version, base, prefix }: Range): string {
  const size = version === 6 ? 16 : 8;
  const parts = Array.from({ length: version === 6 ? 8 : 4 }, (_, i) => (base >> BigInt(bits({ version }) - size * (i + 1))) & ((1n << BigInt(size)) - 1n));
  return `${version === 6 ? parts.map((p) => p.toString(16)).join(":") : parts.join(".")}/${prefix}`;
}
