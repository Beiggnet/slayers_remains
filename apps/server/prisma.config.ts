import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Absente pendant la construction de l'image, où seul `prisma generate` est lancé.
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});
