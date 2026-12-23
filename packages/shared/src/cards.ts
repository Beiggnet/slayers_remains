/**
 * Les sept cartes de la main de départ, identique pour les deux joueurs. Elles portent le nom de leur
 * pouvoir : le nom et l'image affichés dépendent de l'univers choisi et n'existent que dans le front.
 */
export const CARDS = [
  'REMOVAL',
  'REVEAL',
  'REVERSE',
  'DOUBLE',
  'CANCEL',
  'BOOST',
  'BEATER',
] as const;

export type Card = (typeof CARDS)[number];
