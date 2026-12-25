import { readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkDrawings } from '../drawing-checks';

const FOLDER = 'src/assets/portals';
const files = readdirSync(FOLDER).filter((name) => name.endsWith('.svg'));

test('les cinq dessins sont là', () => {
  expect(files.sort()).toEqual([
    'empty.svg',
    'martial-arts.svg',
    'medieval.svg',
    'sci-fi.svg',
    'western.svg',
  ]);
});

checkDrawings(files.map((name) => `${FOLDER}/${name}`));
