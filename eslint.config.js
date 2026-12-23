import path from 'node:path';
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import frontBoundary from './eslint/front-boundary.js';

/** Interdit d'importer les modules qui correspondent à l'un des motifs. */
const forbidImports = (group, message) => ({
  'no-restricted-imports': ['error', { patterns: [{ group, message }] }],
});

export default defineConfig(
  globalIgnores(['**/dist/', 'apps/server/src/generated/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Fichiers absents des tsconfig : les règles qui dépendent des types ne s'y appliquent pas.
    files: ['**/*.test.ts', 'apps/server/prisma.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['apps/web/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}'],
    extends: [reactHooks.configs.flat.recommended],
    plugins: { 'slayers-remains': { rules: { 'front-boundary': frontBoundary } } },
    rules: {
      'slayers-remains/front-boundary': [
        'error',
        { root: path.join(import.meta.dirname, 'apps/web') },
      ],
    },
  },
  {
    files: ['packages/rules/**/*.ts'],
    rules: forbidImports(
      ['node:*', '@nestjs/*', '@colyseus/*', '@prisma/*', '**/apps/**'],
      'Le moteur de règles reste pur : ni réseau, ni base de données, ni framework.',
    ),
  },
  prettier,
);
