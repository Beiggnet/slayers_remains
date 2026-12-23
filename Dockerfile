# Image de développement, commune aux services web, server et tools.
FROM node:24-alpine

RUN npm install --global pnpm@12.30.1

WORKDIR /app
RUN chown node:node /app
USER node

# Copiés avant le code, pour ne réinstaller que si les dépendances changent.
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --chown=node:node apps/server/package.json apps/server/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node packages/rules/package.json packages/rules/
COPY --chown=node:node packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY --chown=node:node . .
