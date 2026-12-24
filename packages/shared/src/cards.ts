/**
 * Les sept cartes de la main de départ, identique pour les deux joueurs, avec leur valeur de base,
 * avant le bonus de BOOST. Elles portent le nom de leur pouvoir : le nom et l'image affichés
 * dépendent de l'univers choisi et n'existent que dans le front.
 */
export const CARD_VALUES = {
  REMOVAL: 1,
  REVEAL: 2,
  REVERSE: 3,
  DOUBLE: 4,
  CANCEL: 5,
  BOOST: 6,
  BEATER: 7,
} as const;

export type Card = keyof typeof CARD_VALUES;

/** Les sept cartes, dans l'ordre de CARD_VALUES. */
export const CARDS = Object.keys(CARD_VALUES) as readonly Card[];
