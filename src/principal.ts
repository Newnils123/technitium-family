import { join } from "node:path";
import { text } from "node:stream/consumers";
import { lireConfiguration } from "./configuration.ts";
import { Moteur } from "./moteur.ts";
import { preparer } from "./preparation.ts";
import { creerServeur } from "./serveur.ts";
import { Sessions } from "./sessions.ts";

const AIDE = `Usage : famille <commande>

  demarrer   lance la page et les horaires (par défaut)
  preparer   crée dans Technitium les profils manquants et l'accès des horaires ;
             le mot de passe Technitium se donne sur l'entrée standard
  sante      vérifie que la page répond`;

const RACINE = join(import.meta.dirname, "..");
const PORT = Number(process.env["PORT"] ?? 8080);

async function principal(commande = "demarrer"): Promise<void> {
  const donnees = process.env["DONNEES"] ?? "/data";
  const cheminJeton = join(donnees, "jeton-horaires");
  const cheminProfils = process.env["PROFILS"] ?? "/configuration/profils.json";
  switch (commande) {
    case "demarrer": {
      const urlTechnitium = adresseTechnitium();
      const moteur = new Moteur({ urlTechnitium, donnees, cheminJeton, cheminProfils, catalogues: join(RACINE, "configuration") });
      const serveur = creerServeur(moteur, new Sessions(urlTechnitium), process.env["NOM_DNS"] ?? "DNS", join(RACINE, "web"));
      serveur.listen(PORT, () => console.log(`Page prête sur le port ${PORT}.`));
      moteur.demarrer();
      for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => process.exit(0));
      return;
    }
    case "preparer": {
      const configuration = lireConfiguration(cheminProfils);
      if (process.stdin.isTTY) console.error("Mot de passe Technitium, puis Entrée et Ctrl+D :");
      const motDePasse = (await text(process.stdin)).trim();
      if (!motDePasse) throw new Error("mot de passe Technitium attendu sur l'entrée standard");
      const utilisateur = process.env["UTILISATEUR_TECHNITIUM"] ?? "admin";
      return preparer({ configuration, donnees, cheminJeton, urlTechnitium: adresseTechnitium(), utilisateur, motDePasse });
    }
    case "sante": {
      const { ok, status } = await fetch(`http://127.0.0.1:${PORT}/api/sante`, { signal: AbortSignal.timeout(5_000) });
      if (!ok) throw new Error(`la page répond ${status}`);
      return;
    }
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
