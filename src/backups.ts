import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEPT = 30;

/** Dated copy of the previous settings. Only the most recent ones are kept. */
export function backUp(folder: string, content: unknown): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `settings-${new Date().toISOString().replaceAll(":", "-")}.json`);
  writeFileSync(path, JSON.stringify(content, null, 1), { mode: 0o600 });
  const old = readdirSync(folder).filter((f) => f.startsWith("settings-")).sort().slice(0, -KEPT);
  for (const f of old) rmSync(join(folder, f));
  return path;
}
