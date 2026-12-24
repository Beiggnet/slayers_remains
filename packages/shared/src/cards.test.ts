import { expect, test } from 'vitest';
import { CARD_VALUES } from './cards.js';

test('chaque carte a la valeur de base fixée par les règles', () => {
  expect(CARD_VALUES).toEqual({
    REMOVAL: 1,
    REVEAL: 2,
    REVERSE: 3,
    DOUBLE: 4,
    CANCEL: 5,
    BOOST: 6,
    BEATER: 7,
  });
});
