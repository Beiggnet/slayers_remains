import type { Card } from '@slayers-remains/shared';

/** Valeur de base de chaque carte, avant le bonus de BOOST. */
export const CARD_VALUES: Readonly<Record<Card, number>> = {
  REMOVAL: 1,
  REVEAL: 2,
  REVERSE: 3,
  DOUBLE: 4,
  CANCEL: 5,
  BOOST: 6,
  BEATER: 7,
};
