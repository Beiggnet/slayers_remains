import type { Card } from '@slayers-remains/shared';
import type { Theme, ThemeId } from './themes';

const CARD_NAMES: Record<ThemeId, Record<Card, string>> = {
  medieval: {
    REMOVAL: 'Flèche',
    REVEAL: 'Voyante',
    REVERSE: 'Gobelins',
    DOUBLE: 'Prince',
    CANCEL: 'Bouffon',
    BOOST: 'Forgeron',
    BEATER: 'Chevalier',
  },
  'sci-fi': {
    REMOVAL: 'Virus',
    REVEAL: 'Extraterrestre',
    REVERSE: 'Hologramme',
    DOUBLE: 'Pilote',
    CANCEL: 'Hackeuse',
    BOOST: "Marchand d'armes",
    BEATER: 'Cyborg',
  },
  western: {
    REMOVAL: 'Scorpion',
    REVEAL: 'Savant fou',
    REVERSE: 'Hors-la-loi',
    DOUBLE: 'Shérif',
    CANCEL: 'Tenancier',
    BOOST: 'Banquier',
    BEATER: 'Maire',
  },
  'martial-arts': {
    REMOVAL: 'Capoeira',
    REVEAL: 'Kendo',
    REVERSE: 'Karaté',
    DOUBLE: "Tir à l'arc",
    CANCEL: 'Lutte',
    BOOST: 'Boxe',
    BEATER: 'Sumo',
  },
};

export function cardName(card: Card, theme: Theme): string {
  return CARD_NAMES[theme.id][card];
}

/** Une carte adverse citée ici porte son nom dans l'univers de l'adversaire. */
export function powerText(card: Card, opponentTheme: Theme): string {
  switch (card) {
    case 'REMOVAL':
      // Espaces insécables : les guillemets restent avec le nom.
      return `Gagne toute la partie si ton adversaire joue «\u00A0${cardName('BEATER', opponentTheme)}\u00A0».`;
    case 'REVEAL':
      return 'Au tour suivant, tu vois la carte adverse avant de jouer.';
    case 'REVERSE':
      return 'Inverse la manche : la plus petite valeur gagne.';
    case 'DOUBLE':
      return 'Rapporte 2 points au lieu de 1 si elle gagne la manche.';
    case 'CANCEL':
      return 'Annule le pouvoir de la carte adverse.';
    case 'BOOST':
      return 'Ajoute 2 à la valeur de la prochaine carte que tu joueras.';
    case 'BEATER':
      return 'Aucun pouvoir.';
  }
}
