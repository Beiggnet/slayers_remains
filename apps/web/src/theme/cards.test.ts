// @vitest-environment jsdom
import { type Card, CARDS, THEME_COUNT } from '@slayers-remains/shared';
import { expect, test } from 'vitest';
import { cardName, powerText } from './cards';
import { DEFAULT_THEME, themeByNumber, themeNumber, THEMES } from './themes';

test('les noms sont ceux de la référence, dans les quatre univers', () => {
  const names = THEMES.map((theme) => [theme.id, ...CARDS.map((card) => cardName(card, theme))]);
  expect(names).toEqual([
    ['medieval', 'Flèche', 'Voyante', 'Gobelins', 'Prince', 'Bouffon', 'Forgeron', 'Chevalier'],
    [
      ...['sci-fi', 'Virus', 'Extraterrestre', 'Hologramme', 'Pilote', 'Hackeuse'],
      ...["Marchand d'armes", 'Cyborg'],
    ],
    [
      ...['western', 'Scorpion', 'Savant fou', 'Hors-la-loi', 'Shérif', 'Tenancier'],
      ...['Banquier', 'Maire'],
    ],
    ['martial-arts', 'Capoeira', 'Kendo', 'Karaté', "Tir à l'arc", 'Lutte', 'Boxe', 'Sumo'],
  ]);
});

test('chaque univers a un numéro, connu du serveur', () => {
  expect(THEMES).toHaveLength(THEME_COUNT);
  expect(THEMES.map(themeNumber)).toEqual([0, 1, 2, 3]);
  expect(THEMES.map((theme) => themeByNumber(themeNumber(theme)))).toEqual(THEMES);
  expect(themeByNumber(4)).toBe(DEFAULT_THEME);
});

test("le pouvoir de la carte 1 nomme la carte 7 dans l'univers adverse", () => {
  expect(THEMES.map((theme) => powerText('REMOVAL', theme))).toEqual(
    ['Chevalier', 'Cyborg', 'Maire', 'Sumo'].map(
      (name) => `Gagne toute la partie si ton adversaire joue «\u00A0${name}\u00A0».`,
    ),
  );
});

// Écrit à la main d'après le tableau des cartes de CLAUDE.md.
test.each<[Card, string]>([
  ['REMOVAL', 'Gagne toute la partie si ton adversaire joue «\u00A0Chevalier\u00A0».'],
  ['REVEAL', 'Au tour suivant, tu vois la carte adverse avant de jouer.'],
  ['REVERSE', 'Inverse la manche : la plus petite valeur gagne.'],
  ['DOUBLE', 'Rapporte 2 points au lieu de 1 si elle gagne la manche.'],
  ['CANCEL', 'Annule le pouvoir de la carte adverse.'],
  ['BOOST', 'Ajoute 2 à la valeur de la prochaine carte que tu joueras.'],
  ['BEATER', 'Aucun pouvoir.'],
])('le texte du pouvoir de %s est exact', (card, text) => {
  expect(powerText(card, DEFAULT_THEME)).toBe(text);
});

test('les autres pouvoirs ne nomment aucune carte', () => {
  const names = THEMES.flatMap((theme) => CARDS.map((card) => cardName(card, theme)));
  for (const card of CARDS.filter((card) => card !== 'REMOVAL')) {
    const text = powerText(card, DEFAULT_THEME);
    expect(text).not.toBe('');
    for (const name of names) expect(text).not.toContain(name);
  }
});
