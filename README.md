# slayers_remains

Jeu de cartes en ligne, en 1 contre 1.

## Lancer le projet

Il faut Git et Docker.

1. Copier `.env.example` en `.env`, puis y remplacer les deux valeurs `a-remplacer`.
2. Lancer `docker compose up --build --watch`.
3. Ouvrir http://localhost:5173 : en bas de l'accueil, le serveur, la base de données et le temps réel doivent être « Connecté ».

Les modifications du code sont prises en compte automatiquement. `Ctrl+C` arrête tout ; les données de la base sont conservées.

Pour l'éditeur et les vérifications du code, installer Node 24 et pnpm 12, puis lancer `pnpm install` et `pnpm typecheck`.

## Commandes utiles

| Besoin | Commande |
|---|---|
| Vérifier les types (à lancer en premier) | `pnpm typecheck` |
| Vérifier le style | `pnpm lint` |
| Mettre le code en forme | `pnpm format` |
| Lancer les tests | `pnpm test` |
| Ajouter une dépendance | `docker compose run --build --rm tools pnpm --filter server add <paquet> --lockfile-only` |
| Créer une migration | `docker compose run --build --rm tools pnpm --dir /app/apps/server db:migrate --name <nom>` |

Après un changement de configuration (`tsconfig`, `vite.config.ts`, `prisma.config.ts`), arrêter puis relancer `docker compose up --build --watch`.
