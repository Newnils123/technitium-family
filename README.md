# Technitium Famille

Un filtrage DNS par personne pour [Technitium DNS Server](https://technitium.com/dns/), réglable
à la souris : profils, listes de blocage, applications (TikTok, YouTube, Roblox…) et horaires.
Une seule image Docker, et **aucun historique des sites visités**.

L'image réunit deux interfaces libres et un petit programme qui les prépare :

| Port | Interface | Usage |
|---|---|---|
| 8080 | [technitium-console](https://github.com/byGarcia/technitium-console) | Qui a quel profil, listes, règles |
| 3000 | [Technitium DNS Companion](https://github.com/Fail-Safe/Technitium-DNS-Companion) | Applications et horaires |

## Prérequis

- Technitium DNS Server 15.5 ou plus récent, avec l'application **Advanced Blocking** installée
- Docker avec Compose
- Un mandataire HTTPS (Traefik, Caddy…) : la connexion au port 3000 est refusée sans HTTPS

## Installation

1. Copier `compose.exemple.yml` en `compose.yml` et adapter `TECHNITIUM_URL`.
2. Copier `configuration/profils.exemple.json` en `configuration/profils.json`, puis y mettre ses
   profils et ses réseaux. Ce fichier est ignoré par Git : il décrit la maison.
3. Créer le dossier de données et démarrer :

   ```sh
   mkdir donnees && sudo chown 1000:1000 donnees
   docker compose up -d
   ```

4. Préparer Technitium. Le mot de passe est lu sur l'entrée standard et n'est pas conservé :

   ```sh
   docker compose exec -T technitium-famille famille preparer < mot_de_passe
   docker compose restart
   ```

5. Lire le résultat. Un réseau déjà attribué garde son profil et le programme le signale. C'est le
   cas de `0.0.0.0/0` et `[::]/0` sur un Technitium neuf : sur le port 8080, section *Blocking*, les
   donner au profil voulu pour les appareils inconnus.

La préparation est rejouable : elle ajoute ce qui manque et **ne modifie jamais** un profil, une
application ou un horaire existant. Un élément supprimé à la souris revient donc si on la relance
sans le retirer aussi de `profils.json`.

## Au quotidien

- **Changer un profil ou une liste :** port 8080, section *Blocking*.
- **Bloquer une application :** port 3000, *DNS Filtering*, relier le groupe à un profil, appliquer.
- **Horaires :** port 3000, *DNS Schedules*. Une plage peut passer minuit ; elle est vérifiée
  chaque minute.

## Vie privée

`famille preparer` règle Technitium ainsi :

- les requêtes ne sont pas journalisées ;
- les statistiques restent en mémoire, sur la dernière heure, et ne sont plus écrites sur le disque ;
- seules les erreurs du serveur sont gardées, 7 jours.

Le stockage des requêtes du Companion est coupé, comme le journal d'accès de la console.
N'installez pas les applications *Query Logs* de Technitium si vous voulez que cela reste vrai.

## Sécurité

- Les deux interfaces demandent un compte Technitium. Limitez-les en plus aux postes d'administration.
- Les horaires utilisent un compte à part, `horaires`, qui peut seulement modifier les applications
  DNS. Son jeton est dans `/data/jeton-horaires`, lisible par le conteneur seul. Pour le révoquer :
  supprimer ce compte dans Technitium et ce fichier.
- Avant d'ajouter des profils, l'ancienne configuration est copiée dans `/data/sauvegardes`.
- Si ce conteneur s'arrête, le DNS et les blocages en place continuent. Seuls les horaires se figent.

Un filtre DNS ne voit pas l'intérieur des pages, et n'agit ni en 4G ni à travers un VPN inconnu
des listes. Il complète un bloqueur comme uBlock Origin, sans le remplacer.

## Variables

| Variable | Défaut | Rôle |
|---|---|---|
| `TECHNITIUM_URL` | obligatoire | Adresse de l'API de Technitium |
| `NOM_DNS` | `DNS` | Nom affiché |
| `UTILISATEUR_TECHNITIUM` | `admin` | Compte utilisé par `famille preparer` |
| `PROFILS` | `/configuration/profils.json` | Fichier de profils |
| `DONNEES` | `/data` | Données persistantes |
| `TZ` | `Europe/Zurich` | Fuseau des horaires créés par la préparation |

## Développement

Node 24 ou plus récent exécute directement le TypeScript, sans compilation ni dépendance à l'usage.

```sh
npm ci
npm run verifier   # types et tests
docker build -t technitium-famille:essai .
```

## Publier une version

Pousser une étiquette `vX.Y.Z` : GitHub Actions vérifie, construit pour amd64 et arm64, puis publie
sur `ghcr.io/newnils123/technitium-famille`.

```sh
git tag v0.1.0
git push origin main v0.1.0
```

À la première publication, rendre le paquet public dans ses réglages GitHub si on le souhaite.

## Licence

GPL-3.0 ou ultérieure. Voir [TIERS.md](TIERS.md) pour les projets inclus.
