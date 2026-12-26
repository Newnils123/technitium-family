import { existsSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { readConfiguration } from "./configuration.ts";
import { Engine } from "./engine.ts";
import { renameOldFiles, setting } from "./migration.ts";
import { prepare } from "./preparation.ts";
import { buildServer } from "./server.ts";
import { Sessions } from "./sessions.ts";
import { Troubleshooting } from "./troubleshooting.ts";

const HELP = `Usage: family <command>

  start     serves the page and applies schedules (default)
  prepare   creates in Technitium the missing profiles and the access of the schedules;
            the Technitium password is given on standard input
  health    checks that the page answers`;

/** Commands used up to 0.4. */
const OLD_COMMANDS: Record<string, string> = { demarrer: "start", preparer: "prepare", sante: "health" };
const OLD_PROFILES = "/configuration/profils.json";

const ROOT = join(import.meta.dirname, "..");
const PORT = Number(process.env["PORT"] ?? 8080);

async function main(command = "start"): Promise<void> {
  const dataDir = setting("DATA_DIR") ?? "/data";
  const tokenPath = join(dataDir, "schedules-token");
  const profilesPath = setting("PROFILES_FILE") ?? (existsSync(OLD_PROFILES) ? OLD_PROFILES : "/config/profiles.json");
  switch (OLD_COMMANDS[command] ?? command) {
    case "start": {
      renameOldFiles(dataDir);
      const technitiumUrl = readTechnitiumUrl();
      const engine = new Engine({ technitiumUrl, dataDir, tokenPath, profilesPath, catalogs: join(ROOT, "config") });
      const troubleshooting = new Troubleshooting(engine, technitiumUrl, tokenPath, setting("PAGE_URL"));
      const services = { engine, troubleshooting, sessions: new Sessions(technitiumUrl), name: setting("DNS_NAME") ?? "DNS", language: setting("PAGE_LANGUAGE") };
      buildServer(services, join(ROOT, "web")).listen(PORT, () => console.log(`Page ready on port ${PORT}.`));
      engine.start();
      troubleshooting.watch();
      for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => void stop(troubleshooting));
      return;
    }
    case "prepare": {
      const configuration = readConfiguration(profilesPath);
      if (process.stdin.isTTY) console.error("Technitium password, then Enter and Ctrl+D:");
      const password = (await text(process.stdin)).trim();
      if (!password) throw new Error("Technitium password expected on standard input");
      const user = setting("TECHNITIUM_USER") ?? "admin";
      renameOldFiles(dataDir);
      return prepare({ configuration, dataDir, tokenPath, technitiumUrl: readTechnitiumUrl(), user, password });
    }
    case "health": {
      const { ok, status } = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (!ok) throw new Error(`the page answers ${status}`);
      return;
    }
    default:
      console.log(HELP);
      if (command !== "help") process.exitCode = 2;
  }
}

/** Ends a running troubleshooting session. If this fails or drags on, the next start takes care of it. */
async function stop(troubleshooting: Troubleshooting): Promise<void> {
  if (troubleshooting.current) await Promise.race([troubleshooting.stop().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))]);
  process.exit(0);
}

function readTechnitiumUrl(): string {
  const url = process.env["TECHNITIUM_URL"];
  if (!url) throw new Error("TECHNITIUM_URL is required, for example http://192.168.1.10:5380");
  return url;
}

main(process.argv[2]).catch((e: unknown) => {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
