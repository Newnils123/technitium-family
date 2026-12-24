import { join } from "node:path";
import { text } from "node:stream/consumers";
import { lireConfiguration } from "./configuration.ts";
import { preparer } from "./preparation.ts";
import { demarrer } from "./superviseur.ts";

const AIDE = `Usage : famille <commande>

  demarrer   lance les deux interfaces (par défaut)
  preparer   crée profils, applications et horaires manquants ;
             le mot de passe Technitium se donne sur l'entrée standard
  sante      vérifie que les deux interfaces répondent`;

async function principal(commande = "demarrer"): Promise<void> {
  const donnees = process.env["DONNEES"] ?? "/data";
  const cheminJeton = join(donnees, "jeton-horaires");
  switch (commande) {
    case "demarrer":
      return demarrer({ urlTechnitium: adresseTechnitium(), nom: process.env["NOM_DNS"] ?? "DNS", donnees, cheminJeton });
    case "preparer": {
      const configuration = lireConfiguration(process.env["PROFILS"] ?? "/configuration/profils.json");
      if (process.stdin.isTTY) console.error("Mot de passe Technitium, puis Entrée et Ctrl+D :");
      const motDePasse = (await text(process.stdin)).trim();
      if (!motDePasse) throw new Error("mot de passe Technitium attendu sur l'entrée standard");
      return preparer({
        configuration,
        cheminApplications: join(import.meta.dirname, "../configuration/applications.json"),
        donnees,
        cheminJeton,
        urlTechnitium: adresseTechnitium(),
        utilisateur: process.env["UTILISATEUR_TECHNITIUM"] ?? "admin",
        motDePasse,
        fuseau: process.env["TZ"] ?? "Europe/Zurich",
      });
    }
    case "sante":
      for (const url of ["http://127.0.0.1:8080/", "http://127.0.0.1:3000/api/health"]) {
        const { ok, status } = await fetch(url, { signal: AbortSignal.timeout(5_000) });
        if (!ok) throw new Error(`${url} répond ${status}`);
      }
      return;
    default:
      console.log(AIDE);
      if (commande !== "aide") process.exitCode = 2;
  }
}

function adresseTechnitium(): string {
  const url = process.env["TECHNITIUM_URL"];
  if (!url) throw new Error("TECHNITIUM_URL est obligatoire, par exemple http://192.168.1.10:5380");
  return url;
}

principal(process.argv[2]).catch((e: unknown) => {
  console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
