import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const fontsCss = readFileSync('src/theme/fonts.css', 'utf8');
const imports = [...fontsCss.matchAll(/@import '([^']+)'/g)].map(([, path = '']) => path);
const packages = [...new Set(imports.map((path) => path.split('/').slice(0, 2).join('/')))];

test('toutes les polices viennent du site', () => {
  expect(packages).toHaveLength(6);
  for (const name of packages) expect(name).toMatch(/^@fontsource\//);
  for (const path of ['src/theme/themes.css', 'src/index.css', 'index.html']) {
    expect(readFileSync(path, 'utf8'), path).not.toMatch(/https?:|url\(|@import/);
  }
  expect(fontsCss).not.toMatch(/https?:|url\(/);
});

test('main.tsx charge toutes les feuilles de style', () => {
  const main = readFileSync('src/main.tsx', 'utf8');
  expect([...main.matchAll(/^import '(.+\.css)';$/gm)].map(([, path]) => path)).toEqual([
    './theme/fonts.css',
    './theme/themes.css',
    './index.css',
  ]);
});

test('les pseudos ont leurs lettres roumaines et vietnamiennes', () => {
  for (const weight of [500, 700]) {
    const path = `@fontsource/alegreya-sans/${weight}.css`;
    expect(imports).toContain(path);
    const css = readFileSync(`node_modules/${path}`, 'utf8');
    for (const alphabet of ['latin', 'latin-ext', 'vietnamese']) {
      expect(css).toContain(`alegreya-sans-${alphabet}-${weight}-normal.woff2`);
    }
  }
});

// Vite copie le dossier public tel quel dans le site publié.
test.each(packages)('la licence de %s est livrée avec le site', (name) => {
  const license = readFileSync(`node_modules/${name}/LICENSE`, 'utf8').replaceAll('\r\n', '\n');
  expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1');
  expect(readFileSync('public/licenses/fonts.txt', 'utf8')).toContain(license.trim());
});
