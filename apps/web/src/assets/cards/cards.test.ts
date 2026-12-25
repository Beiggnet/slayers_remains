import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkDrawings } from '../drawing-checks';

/**
 * Début de l'empreinte SHA-256 de chaque dessin, contrôlé à l'œil. Deux cartes échangées, un dos mal
 * placé ou un fichier réenregistré se voient ici. À mettre à jour quand un dessin change exprès.
 */
const FINGERPRINTS = {
  'cards/medieval/REMOVAL.svg': '11a85873',
  'cards/medieval/REVEAL.svg': '5124d507',
  'cards/medieval/REVERSE.svg': 'efb9ff4e',
  'cards/medieval/DOUBLE.svg': '14c29f3d',
  'cards/medieval/CANCEL.svg': '3d32ebef',
  'cards/medieval/BOOST.svg': 'e5c93967',
  'cards/medieval/BEATER.svg': '403d5d6e',
  'cards/medieval/back.svg': 'd4bec614',
  'cards/sci-fi/REMOVAL.svg': '20e60608',
  'cards/sci-fi/REVEAL.svg': '56f322c5',
  'cards/sci-fi/REVERSE.svg': 'bb61cf89',
  'cards/sci-fi/DOUBLE.svg': '2c959952',
  'cards/sci-fi/CANCEL.svg': '3d8bdad8',
  'cards/sci-fi/BOOST.svg': '629d844e',
  'cards/sci-fi/BEATER.svg': '977b1f51',
  'cards/sci-fi/back.svg': '4b6ca4b7',
  'cards/western/REMOVAL.svg': 'd4069da5',
  'cards/western/REVEAL.svg': '1cb0b549',
  'cards/western/REVERSE.svg': 'fc780497',
  'cards/western/DOUBLE.svg': '1c733d83',
  'cards/western/CANCEL.svg': '6bd0111d',
  'cards/western/BOOST.svg': '68fbc033',
  'cards/western/BEATER.svg': '8101f30b',
  'cards/western/back.svg': '5c83c68f',
  'cards/martial-arts/REMOVAL.svg': '4c5ade56',
  'cards/martial-arts/REVEAL.svg': 'a2ae89d3',
  'cards/martial-arts/REVERSE.svg': 'ff716a40',
  'cards/martial-arts/DOUBLE.svg': '7c408870',
  'cards/martial-arts/CANCEL.svg': '531a6193',
  'cards/martial-arts/BOOST.svg': '771ab470',
  'cards/martial-arts/BEATER.svg': '4f210969',
  'cards/martial-arts/back.svg': '7288b433',
  'sceneries/medieval.svg': 'b62c9af2',
  'sceneries/sci-fi.svg': '8fb9d453',
  'sceneries/western.svg': '9aef2847',
  'sceneries/martial-arts.svg': '2eb29e9e',
};

const files = ['cards', 'sceneries'].flatMap((folder) =>
  readdirSync(`src/assets/${folder}`, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.svg'))
    .map((path) => `${folder}/${path.replaceAll('\\', '/')}`),
);

test('les 36 dessins sont là, chacun à sa place', () => {
  expect(files).toHaveLength(36);
  expect(
    Object.fromEntries(
      files.map((path) => {
        const hash = createHash('sha256').update(readFileSync(`src/assets/${path}`));
        return [path, hash.digest('hex').slice(0, 8)];
      }),
    ),
  ).toEqual(FINGERPRINTS);
});

checkDrawings(files.map((path) => `src/assets/${path}`));
