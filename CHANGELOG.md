# Journal des versions

## 0.4.0

- Le dépannage en direct lève le filtrage du profil pendant 5 minutes et montre tout ce qu'il aurait
  bloqué : les sites demandés après une redirection apparaissent aussi. La liste *Menaces* reste active.
- Les alias DNS sont suivis, comme le fait Technitium.

## 0.3.0

- Nouvel onglet « Un site ne marche pas ? » : la règle qui bloque un site, et un bouton pour l'autoriser.
- Dépannage en direct : les sites refusés aux appareils d'un profil pendant 5 minutes, sans rien
  enregistrer. Facultatif : demande l'application *Log Exporter* et la variable `ADRESSE_PAGE`.

## 0.2.1

- PlayStation, Valorant, Messenger et Blizzard manquaient dans la page.

## 0.2.0

- Une seule page pour les profils, applications, horaires, listes et sites, sur le seul port 8080.
- Un seul programme sans dépendance : technitium-console, Technitium DNS Companion et nginx sont retirés.
- Cinq modèles de départ : Essentiel, Standard, Famille, Strict, TV et objets.
- Nouvelles listes : publicité francophone, rencontres, piratage, télémétrie des marques.
- Noms donnés aux appareils, groupes de sites personnels, listes personnelles.
- Catalogue d'applications mis à jour chaque semaine.
- Copie de l'ancien réglage avant chaque modification.

**En venant de 0.1.0 :** les groupes et horaires créés dans l'ancien Companion ne sont pas repris ;
les profils de Technitium restent en place. Le port 3000 disparaît. Une fois la page vérifiée,
`companion.sqlite*`, `cache` et `dns-filtering-snapshots` peuvent être supprimés de `/data`.

## 0.1.0

- Image unique : technitium-console 1.4.8 et Technitium DNS Companion 1.13.0.
- Préparation rejouable des profils, des applications et des horaires.
- Compte limité pour les horaires.
- Aucun historique des requêtes.
