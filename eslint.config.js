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

const PURE_ENGINE =
  "Le moteur de règles n'utilise ni l'heure ni le hasard. Les recevoir en paramètre si besoin.";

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
    rules: {
      ...forbidImports(
        ['node:*', '@nestjs/*', '@colyseus/*', '@prisma/*', '**/apps/**'],
        'Le moteur de règles reste pur : ni réseau, ni base de données, ni framework.',
      ),
      // Mêmes entrées, même résultat : tout ce qui varie d'un appel à l'autre est interdit.
      'no-restricted-globals': [
        'error',
        ...['Date', 'Intl', 'performance', 'crypto', 'setTimeout', 'setInterval', 'globalThis'].map(
          (name) => ({ name, message: PURE_ENGINE }),
        ),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: PURE_ENGINE },
      ],
      // Math ne sert que sous la forme Math.max(…), pour que Math.random ne passe pas par un alias.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            ':not(MemberExpression) > Identifier[name="Math"], MemberExpression[computed=true] > Identifier[name="Math"]',
          message: 'Écrire Math.max(…) directement, sans alias ni nom calculé.',
        },
      ],
    },
  },
  prettier,
);
