# La réplication des données Pix

## Pourquoi ce projet

Pix a besoin d'analyser ses données sans ralentir la plateforme utilisée par ses utilisateurs. Ce projet copie donc régulièrement la base de données de production vers une base dédiée à l'analyse (la base cible). Il y ajoute les contenus pédagogiques (référentiels, compétences, épreuves, etc.), puis prévient les outils qui utilisent ces données que la copie est prête.

L'import hebdomadaire des formations CPF est un traitement indépendant, documenté dans [cpf/README.md](../cpf/README.md).

## Vue d'ensemble

```mermaid
flowchart TD
    P[Préparation] --> F[Copie complète]
    P --> I[Copie incrémentale]
    F --> L[Contenus pédagogiques]
    I --> L
    L --> N[Notification]
```

La réplication se lance automatiquement selon une fréquence configurée. Chaque phase ne démarre que si la précédente a réussi. Les copies complète et incrémentale tournent en même temps.

## Les phases

### 1. Préparation

Au démarrage, l'application installe les outils nécessaires pour dialoguer avec la base de données. Elle marque aussi comme échouée toute réplication restée en cours suite à un arrêt brutal, pour ne pas la laisser dans un état incertain.

### 2. Copie complète

La plupart des tables sont recopiées entièrement à chaque exécution. La base cible repart ainsi d'une photo fidèle et à jour de la production.

Cette phase se déroule en plusieurs étapes :

1. **Sauvegarde de la source** : une photo de la base de production est prise. Les tables copiées en incrémental ou exclues de la réplication n'en font pas partie.
2. **Nettoyage de la cible** : les anciennes tables de la base cible sont supprimées, sauf celles copiées en incrémental, qui conservent leur historique.
3. **Restauration** : la photo est chargée dans la base cible.
4. **Masquage des mots de passe** : les mots de passe des utilisateurs sont tronqués au moment où ils arrivent dans la base cible. Ils ne sont donc jamais exploitables depuis la base d'analyse.
5. **Compatibilité** : une ancienne table renommée (`schooling-registrations`) reste accessible sous son ancien nom, pour ne pas casser les requêtes existantes.
6. **Enrichissement** : des index sont ajoutés sur quelques tables très utilisées dans les analyses (`knowledge-elements`, `answers`, `users`) pour accélérer les requêtes.

Par défaut, les liens entre tables (clés étrangères) ne sont pas restaurés. Ce comportement est réglable (voir [Configuration](#configuration)).

### 3. Copie incrémentale

Certaines tables sont trop volumineuses pour être recopiées entièrement chaque fois. Pour elles, seules les nouveautés depuis la dernière exécution sont copiées.

Le mode de copie se choisit table par table :

| Mode | Ce qui est copié | Quand l'utiliser | Limites |
|---|---|---|---|
| Complète (par défaut) | Toute la table | Tables de taille raisonnable | Aucune |
| `incremental` | Les nouvelles lignes uniquement | Tables où les lignes sont seulement ajoutées, jamais modifiées (ex. `answers`, `knowledge-elements`) | Une ligne modifiée en source n'est pas mise à jour dans la cible |
| `incremental-updated-at` | Les lignes nouvelles et modifiées | Tables volumineuses où les lignes peuvent changer | Une ligne supprimée en source reste dans la cible. Si la structure de la table diffère entre source et cible, la réplication échoue |
| `none` | Rien | Tables inutiles pour l'analyse | La table n'existe pas dans la cible |

Une table en mode incrémental doit déjà contenir des données dans la cible. Sur une base cible neuve, toutes les tables sont d'abord copiées en mode complet, puis on bascule les plus volumineuses en incrémental.

Si aucune table n'est configurée en incrémental, cette phase ne fait rien.

### 4. Contenus pédagogiques

Les contenus pédagogiques (référentiels, domaines, compétences, sujets, acquis, épreuves, illustrations, etc.) ne sont pas stockés dans la base de production. Ils viennent de l'outil d'édition des contenus (LCMS).

À chaque exécution, les tables de contenus de la base cible sont vidées puis remplies avec la dernière version disponible. Les textes sont importés en français.

### 5. Notification

Une fois tout terminé, la réplication prévient les outils qui en dépendent en appelant une ou plusieurs adresses web configurées (webhooks). Ces outils peuvent alors lancer leurs propres traitements sur des données à jour.

## En cas d'échec

- Une phase en échec est relancée automatiquement, jusqu'à 10 tentatives par défaut, avec un délai qui s'allonge entre chaque essai.
- Si elle échoue définitivement, les phases suivantes ne sont pas lancées. La prochaine exécution planifiée repartira du début.
- Aucune notification n'est envoyée en cas d'échec : seul le succès est signalé.
- Une phase peut être relancée à la main. Toutes les phases qui la suivent s'enchaînent ensuite normalement :

| Commande | Relance à partir de |
|---|---|
| `npm run restart:full-replication` | La copie complète et incrémentale |
| `npm run restart:learning-content-replication` | Les contenus pédagogiques |
| `npm run restart:notification` | La notification |

## Configuration

La réplication se règle par des variables d'environnement.

### Planification et relances

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `SCHEDULE` | Fréquence de lancement de la réplication, au format cron, heure de Paris | `10 5 * * *` |
| `MAX_ATTEMPT_NB` | Nombre maximum de tentatives pour une phase, première tentative comprise | `10` |
| `EXPONENTIAL_RETRY_DELAY` | Délai de base entre deux tentatives, en millisecondes. Il double à chaque nouvel essai | `1000` |
| `REDIS_URL` | Adresse de la file d'attente qui orchestre les phases | `redis://127.0.0.1:6379` |

### Bases de données

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `SOURCE_DATABASE_URL` | Base de production à copier. L'utilisateur ne doit pas être `postgres` | Base locale de développement |
| `DATABASE_URL` | Base cible, remplie par la copie complète et les contenus pédagogiques | Base locale de développement |
| `TARGET_DATABASE_URL` | Base cible utilisée par la copie incrémentale, normalement la même que `DATABASE_URL` | Base locale de développement |

### Comportement de la réplication

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `BACKUP_MODE` | Mode de copie de chaque table, au format JSON. Les tables non citées sont copiées entièrement. Voir [Copie incrémentale](#3-copie-incrémentale). Exemple : `{"answers":"incremental","users":"none"}` | `{}` |
| `RESTORE_FK_CONSTRAINTS` | Restaurer (`true`) ou non (`false`) les liens entre tables | `false` |
| `PG_RESTORE_JOBS` | Nombre de chargements menés en parallèle pendant la restauration. Plus il est élevé, plus la restauration est rapide, mais plus la base cible est sollicitée | `4` |
| `PG_DUMP_COMPRESS_MODE` | Niveau de compression de la sauvegarde de la source | Choix par défaut de PostgreSQL |
| `DROP_TIMEOUT_MS` | Temps maximum accordé à la suppression d'un élément de la base cible, en millisecondes | `300000` (5 min) |
| `PAGE_CACHE_DROP_INTERVAL_MS` | Fréquence à laquelle la mémoire occupée par la sauvegarde est libérée, en millisecondes. `0` désactive ce mécanisme | `10000` (10 s) |
| `PG_CLIENT_VERSION` | Version des outils PostgreSQL installés à la préparation | `17` |

### Contenus pédagogiques

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `LCMS_API_URL` | Adresse de l'outil d'édition des contenus | Aucune, obligatoire |
| `LCMS_API_KEY` | Clé d'accès à l'outil d'édition des contenus | Aucune, obligatoire |
| `LCMS_OAUTH2_PROXY_BASIC_TOKEN` | Identifiants d'accès supplémentaires, encodés en base64 (`utilisateur:mot de passe`) | Aucune, obligatoire |

### Notification

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `NOTIFICATIONS` | Liste des adresses à prévenir en fin de réplication, au format JSON. Chaque entrée contient une adresse (`url`) et, si besoin, un jeton d'accès (`token`) et un contenu à envoyer (`body`). Exemple : `[{"url":"https://example.com/webhook","token":"Bearer abc"}]` | `[]` |

### Environnement d'exécution

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `NODE_ENV` | `production` en production. Hors `production` et `test`, la configuration est lue dans un fichier `.env` local | Aucune |
| `APP` | Nom de l'application, affiché dans les journaux et transmis à l'outil d'édition des contenus | Fourni par l'hébergeur |
