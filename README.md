# Technitium Famille

Un filtrage DNS par personne pour [Technitium DNS Server](https://technitium.com/dns/), réglable
à la souris : profils, listes de blocage, applications (TikTok, YouTube, Roblox…) et horaires.
Une seule image Docker, et **aucun historique des sites visités**.

Tout se règle sur une seule page, avec son compte Technitium. Pour chaque profil, elle montre :

- **Modèle** : Essentiel, Standard, Famille, Strict ou TV et objets, comme point de départ ;
- **Appareils** : les plages d'adresses et les appareils qui le suivent, avec un nom pour chacun ;
- **Horaires** : les applications bloquées à certaines heures ;
- **Applications** : TikTok, YouTube, Roblox… bloquées ou autorisées d'un clic, et ses propres
  groupes de sites ;
- **Listes** : publicité, menaces, pornographie, jeux d'argent… ;
- **Sites** : toujours bloqués ou toujours autorisés.

Un onglet « Un site ne marche pas ? » explique les blocages :

- **Vérifier un site** : la règle qui le bloque dans chaque profil, et un bouton pour l'autoriser ;
- **Dépanner en direct** : lève le filtrage d'un profil pendant 5 minutes et montre tout ce qu'il aurait
  bloqué, y compris après une redirection. La liste *Menaces* reste active si le profil l'utilise.

Un seul programme sans dépendance sert la page et applique les horaires. Il parle directement à
Technitium, qui reste la référence : un changement fait dans sa console apparaît aussi ici.

## Prérequis

- Technitium DNS Server 15.5 ou plus récent, avec l'application **Advanced Blocking** installée
- Docker avec Compose
- Un mandataire HTTPS (Traefik, Caddy…) : la connexion ne fonctionne pas sans HTTPS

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
   ```

5. Lire le résultat. Un réseau déjà attribué garde son profil et le programme le signale. C'est le
   cas de `0.0.0.0/0` et `[::]/0` sur un Technitium neuf : ouvrir le profil voulu et choisir
   « Utiliser ce profil pour les appareils inconnus ».

6. Pour le dépannage en direct (facultatif), installer l'application **Log Exporter** dans Technitium
   et régler `ADRESSE_PAGE`. Laisser ses envois désactivés : la page les active le temps voulu.

La préparation est rejouable : elle ajoute ce qui manque et **ne modifie jamais** un profil existant.
Un profil supprimé dans la page revient donc si on la relance sans le retirer aussi de
`profils.json`. Les horaires de ce fichier ne sont repris qu'au tout premier démarrage.

## Bon à savoir

- Le réseau le plus précis l'emporte : une adresse seule passe avant la plage qui la contient.
- Dans un horaire, un jour coché est celui où la plage **commence**. « Lundi, de 22:30 à 07:00 »
  couvre la nuit de lundi à mardi.
- Un site toujours autorisé passe avant les listes, les applications et les horaires.
- Un modèle remplace les listes et les applications d'un profil. Ses appareils, horaires et sites
  restent. Les modèles se modifient dans `configuration/modeles.json`.
- Le catalogue d'applications est mis à jour chaque semaine. Les sites ajoutés à la main sont gardés.
- Si deux personnes modifient les réglages en même temps, la seconde est prévenue et rien n'est écrasé.

## Vie privée

`famille preparer` règle Technitium ainsi :

- les requêtes ne sont pas journalisées ;
- les statistiques restent en mémoire, sur la dernière heure, et ne sont plus écrites sur le disque ;
- seules les erreurs du serveur sont gardées, 7 jours.

Ce programme n'enregistre ni requêtes DNS, ni accès à sa page.

Le dépannage en direct est la seule exception, et rien n'en est écrit sur le disque. Une fois lancé par
une personne qui peut modifier les réglages, Technitium envoie toutes ses requêtes à ce programme
pendant 5 minutes au plus. Il garde en mémoire les seuls sites que le profil choisi aurait bloqués, puis les efface. Les
personnes connectées à la page voient cette liste. À la fin, l'envoi est coupé et
le filtrage rétabli. Après une panne, ce programme le refait dès son redémarrage. Les dernières secondes de requêtes peuvent rester dans la
mémoire de Technitium jusqu'à la séance suivante, où elles sont ignorées, ou son redémarrage.

N'installez pas les applications *Query Logs* de Technitium si vous voulez que cela reste vrai.

## Sécurité

- La page demande un compte Technitium et suit ses droits : sans droit de modification sur les
  applications DNS, elle est en lecture seule. La double authentification est prise en charge.
  Limiter en plus la page aux postes d'administration.
- Le jeton Technitium reste sur le serveur. Quatre échecs de connexion imposent 5 minutes d'attente.
- Les horaires utilisent un compte à part, `horaires`, qui peut seulement modifier les applications
  DNS. Son jeton est dans `/data/jeton-horaires`, lisible par le conteneur seul. Pour le révoquer :
  supprimer ce compte dans Technitium et ce fichier.
- Avant chaque modification, l'ancien réglage est copié dans `/data/sauvegardes` (30 copies gardées).
- Si ce conteneur s'arrête, le DNS et les blocages en place continuent. Seuls les horaires se figent.
- Pendant un dépannage en direct, tous les appareils du profil sont sans filtrage, liste *Menaces* à part.
  Technitium montre alors un groupe « Dépannage en direct : … ». Si ce conteneur s'arrête à ce moment et
  ne redémarre pas, le filtrage reste levé : rendre ses réseaux au profil dans Technitium.

Un filtre DNS ne voit pas l'intérieur des pages, et n'agit ni en 4G ni à travers un VPN inconnu
des listes. Il complète un bloqueur comme uBlock Origin, sans le remplacer.

## Variables

| Variable | Défaut | Rôle |
|---|---|---|
| `TECHNITIUM_URL` | obligatoire | Adresse de l'API de Technitium |
| `ADRESSE_PAGE` | aucun | Adresse de ce programme vue par Technitium, par exemple `http://192.168.1.11:8080`. Active le dépannage en direct |
| `NOM_DNS` | `DNS` | Nom affiché |
| `UTILISATEUR_TECHNITIUM` | `admin` | Compte utilisé par `famille preparer` |
| `PROFILS` | `/configuration/profils.json` | Fichier de profils |
| `DONNEES` | `/data` | Données persistantes |
| `TZ` | `UTC` | Fuseau des horaires, par exemple `Europe/Zurich` |

## Développement

Node 24 ou plus récent exécute directement le TypeScript de `src/`. La page, dans `web/`, est en
JavaScript vérifié par TypeScript. Ni compilation, ni dépendance à l'usage.

```sh
npm ci
npm run verifier   # types et tests
docker build -t technitium-famille:essai .
```

## Publier une version

Fusionner sur `main`, puis pousser une étiquette `vX.Y.Z` : GitHub Actions vérifie, construit pour amd64 et arm64, puis publie
sur `ghcr.io/newnils123/technitium-famille`.

```sh
git tag v0.2.0
git push origin v0.2.0
```

À la première publication, rendre le paquet public dans ses réglages GitHub si on le souhaite.

## Licence

GPL-3.0 ou ultérieure. Voir [TIERS.md](TIERS.md) pour les projets inclus.
