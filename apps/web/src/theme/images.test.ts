import { type Card, CARDS } from '@slayers-remains/shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { backImage, cardImage, preloadImages, sceneryImage } from './images';
import { type ThemeId, THEMES } from './themes';

const theme = (id: ThemeId) => {
  const found = THEMES.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Univers « ${id} » introuvable`);
  return found;
};

/** Écrit à la main : ne pas le calculer à partir du code testé. */
const CARD_FILES: Record<ThemeId, Record<Card, string>> = {
  medieval: {
    REMOVAL: '/src/assets/cards/medieval/REMOVAL.svg',
    REVEAL: '/src/assets/cards/medieval/REVEAL.svg',
    REVERSE: '/src/assets/cards/medieval/REVERSE.svg',
    DOUBLE: '/src/assets/cards/medieval/DOUBLE.svg',
    CANCEL: '/src/assets/cards/medieval/CANCEL.svg',
    BOOST: '/src/assets/cards/medieval/BOOST.svg',
    BEATER: '/src/assets/cards/medieval/BEATER.svg',
  },
  'sci-fi': {
    REMOVAL: '/src/assets/cards/sci-fi/REMOVAL.svg',
    REVEAL: '/src/assets/cards/sci-fi/REVEAL.svg',
    REVERSE: '/src/assets/cards/sci-fi/REVERSE.svg',
    DOUBLE: '/src/assets/cards/sci-fi/DOUBLE.svg',
    CANCEL: '/src/assets/cards/sci-fi/CANCEL.svg',
    BOOST: '/src/assets/cards/sci-fi/BOOST.svg',
    BEATER: '/src/assets/cards/sci-fi/BEATER.svg',
  },
  western: {
    REMOVAL: '/src/assets/cards/western/REMOVAL.svg',
    REVEAL: '/src/assets/cards/western/REVEAL.svg',
    REVERSE: '/src/assets/cards/western/REVERSE.svg',
    DOUBLE: '/src/assets/cards/western/DOUBLE.svg',
    CANCEL: '/src/assets/cards/western/CANCEL.svg',
    BOOST: '/src/assets/cards/western/BOOST.svg',
    BEATER: '/src/assets/cards/western/BEATER.svg',
  },
  'martial-arts': {
    REMOVAL: '/src/assets/cards/martial-arts/REMOVAL.svg',
    REVEAL: '/src/assets/cards/martial-arts/REVEAL.svg',
    REVERSE: '/src/assets/cards/martial-arts/REVERSE.svg',
    DOUBLE: '/src/assets/cards/martial-arts/DOUBLE.svg',
    CANCEL: '/src/assets/cards/martial-arts/CANCEL.svg',
    BOOST: '/src/assets/cards/martial-arts/BOOST.svg',
    BEATER: '/src/assets/cards/martial-arts/BEATER.svg',
  },
};

describe.each(Object.entries(CARD_FILES) as [ThemeId, Record<Card, string>][])(
  '%s',
  (id, files) => {
    test('chaque carte, le dos et le décor ont leur dessin', () => {
      expect(Object.fromEntries(CARDS.map((card) => [card, cardImage(card, theme(id))]))).toEqual(
        files,
      );
      expect(backImage(theme(id))).toBe(`/src/assets/cards/${id}/back.svg`);
      expect(sceneryImage(theme(id))).toBe(`/src/assets/sceneries/${id}.svg`);
    });
  },
);

describe('préchargement', () => {
  const loaded: string[] = [];
  class FakeImage {
    set src(url: string) {
      loaded.push(url);
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    loaded.length = 0;
  });

  test('deux univers : 18 dessins, dans un ordre qui ne dépend pas de celui des joueurs', () => {
    vi.stubGlobal('Image', FakeImage);
    const images = preloadImages([theme('western'), theme('sci-fi')]);
    const expected = [
      ...Object.values(CARD_FILES['sci-fi']),
      '/src/assets/cards/sci-fi/back.svg',
      '/src/assets/sceneries/sci-fi.svg',
      ...Object.values(CARD_FILES.western),
      '/src/assets/cards/western/back.svg',
      '/src/assets/sceneries/western.svg',
    ];
    expect(loaded).toEqual(expected);
    // Rendues à l'appelant, qui les garde.
    expect(images).toHaveLength(18);

    loaded.length = 0;
    preloadImages([theme('sci-fi'), theme('western')]);
    expect(loaded).toEqual(expected);
  });

  test('deux fois le même univers : chaque dessin une seule fois', () => {
    vi.stubGlobal('Image', FakeImage);
    preloadImages([theme('medieval'), theme('medieval')]);
    expect(loaded).toHaveLength(9);
    expect(new Set(loaded).size).toBe(9);
  });
});
