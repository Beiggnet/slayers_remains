// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readTheme, saveTheme } from './theme-storage';
import { DEFAULT_THEME, THEMES } from './themes';

const NAME = 'slayers-remains:theme';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('médiéval par défaut', () => {
  expect(DEFAULT_THEME.id).toBe('medieval');
  expect(readTheme()).toBe(DEFAULT_THEME);
});

test.each(THEMES)('retient $name', (theme) => {
  saveTheme(theme);
  expect(localStorage.getItem(NAME)).toBe(theme.id);
  expect(readTheme()).toBe(theme);
});

test.each(['', 'Western', 'pirates', 'toString', '{"id":"western"}'])(
  'la valeur inconnue %j donne le médiéval',
  (text) => {
    localStorage.setItem(NAME, text);
    expect(readTheme()).toBe(DEFAULT_THEME);
  },
);

test("un stockage interdit d'accès ne provoque aucune erreur", () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Accès refusé', 'SecurityError');
  });
  expect(() => saveTheme(DEFAULT_THEME)).not.toThrow();
  expect(readTheme()).toBe(DEFAULT_THEME);
});

test('un stockage plein ne provoque aucune erreur', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Plein', 'QuotaExceededError');
  });
  expect(() => saveTheme(DEFAULT_THEME)).not.toThrow();
});
