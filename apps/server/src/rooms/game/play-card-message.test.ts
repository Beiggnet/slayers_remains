import { CARDS } from '@slayers-remains/shared';
import { expect, test } from 'vitest';
import { parsePlayCardMessage } from './play-card-message.js';

test('un message bien formé est accepté pour chaque carte', () => {
  for (const card of CARDS) {
    expect(parsePlayCardMessage({ round: 3, card })).toStrictEqual({ round: 3, card });
  }
});

test.each([
  ['absent', undefined],
  ['null', null],
  ['texte', 'DOUBLE'],
  ['nombre', 4],
  ['tableau', [0, 'DOUBLE']],
  ['objet vide', {}],
  ['sans manche', { card: 'DOUBLE' }],
  ['sans carte', { round: 0 }],
  ['champ mal nommé', { round: 0, name: 'DOUBLE' }],
  ['manche en texte', { round: '0', card: 'DOUBLE' }],
  ['manche décimale', { round: 0.5, card: 'DOUBLE' }],
  ['manche NaN', { round: NaN, card: 'DOUBLE' }],
  ['manche infinie', { round: Infinity, card: 'DOUBLE' }],
  ['manche null', { round: null, card: 'DOUBLE' }],
  ['carte inconnue', { round: 0, card: 'JOKER' }],
  ['carte en minuscules', { round: 0, card: 'double' }],
  ['carte cachée', { round: 0, card: 'HIDDEN' }],
  ['carte constructor', { round: 0, card: 'constructor' }],
  ['carte toString', { round: 0, card: 'toString' }],
  ['carte __proto__', { round: 0, card: '__proto__' }],
  ['carte donnée par sa valeur', { round: 0, card: 4 }],
  ['carte dans un tableau', { round: 0, card: ['DOUBLE'] }],
  ['carte très longue', { round: 0, card: 'DOUBLE'.repeat(500) }],
  ['valeur ajoutée', { round: 0, card: 'DOUBLE', finalValue: 99 }],
  ['place ajoutée', { round: 0, card: 'DOUBLE', slot: 'PLAYER_2' }],
  ['champs hérités', Object.create({ round: 0, card: 'DOUBLE' })],
])('message refusé : %s', (_, message: unknown) => {
  expect(parsePlayCardMessage(message)).toBeNull();
});
