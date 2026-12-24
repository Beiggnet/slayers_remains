// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createSeatStorage } from './seat-storage';

const NAME = 'slayers-remains:seat';
const SEAT = { code: 'K7M2QX', seatKey: 'a'.repeat(32), nickname: 'Léo', theme: 0 };
const OTHER = { code: 'ABCDEF', seatKey: 'b'.repeat(32), nickname: 'Maëlle', theme: 3 };
const storage = createSeatStorage();

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

test("l'onglet et le navigateur gardent chacun leur place", () => {
  expect(storage.readTab()).toBeNull();
  expect(storage.readBrowser()).toBeNull();

  expect(storage.saveTab(SEAT)).toBe(true);
  expect(storage.saveBrowser(OTHER)).toBe(true);

  expect(storage.readTab()).toEqual(SEAT);
  expect(storage.readBrowser()).toEqual(OTHER);
  expect(sessionStorage.getItem(NAME)).toContain(SEAT.seatKey);
  expect(localStorage.getItem(NAME)).toContain(OTHER.seatKey);

  storage.clearTab();
  expect(storage.readTab()).toBeNull();
  expect(storage.readBrowser()).toEqual(OTHER);
});

test("la place d'une autre partie n'est pas effacée du navigateur", () => {
  storage.saveBrowser(OTHER);
  storage.clearBrowser(SEAT.seatKey);
  expect(storage.readBrowser()).toEqual(OTHER);

  storage.clearBrowser(OTHER.seatKey);
  expect(storage.readBrowser()).toBeNull();
});

test.each([
  'pas du JSON',
  'null',
  '3',
  '{}',
  JSON.stringify({ code: 'K7M2QX' }),
  JSON.stringify({ ...SEAT, code: '../../x' }),
  JSON.stringify({ ...SEAT, code: 12 }),
  JSON.stringify({ ...SEAT, seatKey: 'trop court' }),
  JSON.stringify({ ...SEAT, seatKey: 12 }),
  // Place enregistrée avant l'arrivée des pseudos.
  JSON.stringify({ ...SEAT, nickname: undefined }),
  JSON.stringify({ ...SEAT, nickname: null }),
  JSON.stringify({ ...SEAT, nickname: 12 }),
  JSON.stringify({ ...SEAT, nickname: '' }),
  JSON.stringify({ ...SEAT, nickname: 'Léo Max' }),
  JSON.stringify({ ...SEAT, nickname: '__' }),
  JSON.stringify({ ...SEAT, nickname: 'W'.repeat(25) }),
  // Place enregistrée avant l'envoi de l'univers.
  JSON.stringify({ ...SEAT, theme: undefined }),
  JSON.stringify({ ...SEAT, theme: null }),
  JSON.stringify({ ...SEAT, theme: '1' }),
  JSON.stringify({ ...SEAT, theme: -1 }),
  JSON.stringify({ ...SEAT, theme: 4 }),
  JSON.stringify({ ...SEAT, theme: 1.5 }),
])('la valeur abîmée %s est ignorée et effacée', (text) => {
  sessionStorage.setItem(NAME, text);
  localStorage.setItem(NAME, text);

  expect(storage.readTab()).toBeNull();
  expect(storage.readBrowser()).toBeNull();
  expect(sessionStorage.getItem(NAME)).toBeNull();
  expect(localStorage.getItem(NAME)).toBeNull();
});

test("un stockage interdit d'accès ne provoque aucune erreur", () => {
  const forbid = () => {
    throw new DOMException('Accès refusé', 'SecurityError');
  };
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(forbid);
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(forbid);

  expect(storage.saveTab(SEAT)).toBe(false);
  expect(storage.saveBrowser(SEAT)).toBe(false);
  expect(storage.readTab()).toBeNull();
  expect(storage.readBrowser()).toBeNull();
  expect(() => storage.clearTab()).not.toThrow();
  expect(() => storage.clearBrowser(SEAT.seatKey)).not.toThrow();
});

test('un stockage plein est signalé', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Plein', 'QuotaExceededError');
  });
  expect(storage.saveTab(SEAT)).toBe(false);
  expect(storage.saveBrowser(SEAT)).toBe(false);
});
