// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readNickname, saveNickname } from './nickname-storage';

const NAME = 'slayers-remains:nickname';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('retient le dernier pseudo', () => {
  expect(readNickname()).toBe('');
  saveNickname('Léo');
  saveNickname('Maëlle_2');
  expect(localStorage.getItem(NAME)).toBe('Maëlle_2');
  expect(readNickname()).toBe('Maëlle_2');
});

test.each(['', 'L', '__', 'Léo Max', '<b>Léo</b>', '{"nickname":"Léo"}', 'W'.repeat(25)])(
  'la valeur abîmée %j est ignorée',
  (text) => {
    localStorage.setItem(NAME, text);
    expect(readNickname()).toBe('');
  },
);

test("un stockage interdit d'accès ne provoque aucune erreur", () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Accès refusé', 'SecurityError');
  });
  expect(() => saveNickname('Léo')).not.toThrow();
  expect(readNickname()).toBe('');
});

test('un stockage plein ne provoque aucune erreur', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Plein', 'QuotaExceededError');
  });
  expect(() => saveNickname('Léo')).not.toThrow();
});
