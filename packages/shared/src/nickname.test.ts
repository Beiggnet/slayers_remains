import { describe, expect, test } from 'vitest';
import { checkNickname, NICKNAME_MAX_LENGTH, NICKNAME_MIN_LENGTH } from './nickname.js';

// Les caractères invisibles ou ambigus sont écrits avec leur code, pour rester lisibles ici.

test('un pseudo a de 2 à 24 caractères', () => {
  expect([NICKNAME_MIN_LENGTH, NICKNAME_MAX_LENGTH]).toEqual([2, 24]);
});

test.each([
  'Al',
  'a'.repeat(24),
  'Joueur_42',
  '42',
  '_a',
  'a_',
  '_1',
  '_é_',
  'a__b',
  '__a',
  'Éléonore',
  'Maëlle',
  'François',
  'Œdipe',
  'Łukasz',
  'Žižek',
  'Ștefan',
  'Țiriac',
  'Nguyễn',
  'Phương',
  'Thơ',
  'Ḁỿ',
])('accepté tel quel : %s', (text) => {
  expect(checkNickname(text)).toStrictEqual({ nickname: text });
});

test.each([
  ['À et Ö', '\u00C0\u00D6'],
  ['Ø et ö', '\u00D8\u00F6'],
  ['ø et ž', '\u00F8\u017E'],
  ['Ơ et ơ', '\u01A0\u01A1'],
  ['Ư et ư', '\u01AF\u01B0'],
  ['Ș et ț', '\u0218\u021B'],
  ['Ḁ et ỿ', '\u1E00\u1EFF'],
])('bornes des lettres acceptées : %s', (_, text) => {
  expect(checkNickname(text)).toStrictEqual({ nickname: text });
});

test.each([
  ['1 caractère', 'a'],
  ['25 caractères', 'a'.repeat(25)],
  ['1 lettre accentuée écrite en deux codes', 'e\u0301'],
  ['25 lettres accentuées écrites en deux codes', 'e\u0301'.repeat(25)],
  ['50 000 caractères', 'a'.repeat(50_000)],
])('longueur refusée : %s', (_, text) => {
  expect(checkNickname(text)).toStrictEqual({ error: 'LENGTH' });
});

test.each([
  ['vide', ''],
  ['espaces', '   '],
  ['tabulation et saut de ligne', '\t\n'],
])('pseudo vide : %s', (_, text) => {
  expect(checkNickname(text)).toStrictEqual({ error: 'EMPTY' });
});

describe('caractères refusés, au milieu et seuls', () => {
  test.each([
    ['espace', ' '],
    ['tiret', '-'],
    ['apostrophe', "'"],
    ['apostrophe de téléphone', '\u2019'],
    ['point', '.'],
    ['guillemet', '"'],
    ['dièse', '#'],
    ['arobase', '@'],
    ['barre oblique', '/'],
    ['chevron', '<'],
    ['saut de ligne', '\n'],
    ['caractère nul', '\0'],
    ['multiplication', '\u00D7'],
    ['division', '\u00F7'],
    ['s long, juste après ž', '\u017F'],
    ['juste avant À', '\u00BF'],
    ['juste avant Ơ', '\u019F'],
    ['juste après ơ', '\u01A2'],
    ['juste avant Ư', '\u01AE'],
    ['juste après ư', '\u01B1'],
    ['f crochet', '\u0192'],
    ['b barré', '\u0180'],
    ['clic, proche de !', '\u01C3'],
    ['juste avant Ș', '\u0217'],
    ['juste après ț', '\u021C'],
    ['juste avant Ḁ', '\u1DFF'],
    ['juste après ỿ', '\u1F00'],
    ['emoji', '\u{1F600}'],
    ['moitié d’emoji', '\uD83D'],
    ['cœur', '\u2665'],
    ['a cyrillique', '\u0430'],
    ['alpha grec', '\u03B1'],
    ['idéogramme', '\u4E2D'],
    ['chiffre arabe', '\u0661'],
    ['A pleine largeur', '\uFF21'],
    ['1 entouré', '\u2460'],
    ['espace insécable', '\u00A0'],
    ['espace invisible', '\u200B'],
    ['liaison invisible', '\u200D'],
    ['sens d’écriture inversé', '\u202E'],
    ['accents empilés', 'e\u0301\u0301'],
    ['accent sans lettre composée', 'q\u0301'],
  ])('%s', (_, character) => {
    expect(checkNickname(`Le${character}o`)).toStrictEqual({ error: 'CHARACTER' });
    // Seul, un espace est retiré avec les bords : le pseudo est alors vide.
    const alone = character.trim() === '' ? 'EMPTY' : 'CHARACTER';
    expect(checkNickname(character)).toStrictEqual({ error: alone });
  });

  test('un caractère invisible au bord est refusé, pas retiré', () => {
    expect(checkNickname('Leo\u200B')).toStrictEqual({ error: 'CHARACTER' });
  });
});

test('le caractère interdit est signalé avant la longueur', () => {
  expect(checkNickname('-')).toStrictEqual({ error: 'CHARACTER' });
  expect(checkNickname('-'.repeat(25))).toStrictEqual({ error: 'CHARACTER' });
  expect(checkNickname('\u{1F600}'.repeat(5_000))).toStrictEqual({ error: 'CHARACTER' });
});

test.each([
  ['1 seul', '_'],
  ['2, la longueur minimale', '__'],
  ['24, la longueur maximale', '_'.repeat(24)],
  ['25', '_'.repeat(25)],
  ['50 000', '_'.repeat(50_000)],
  ['espaces aux bords', ' __ '],
])('refusé car fait uniquement de _, quelle que soit la longueur : %s', (_, text) => {
  expect(checkNickname(text)).toStrictEqual({ error: 'ONLY_UNDERSCORES' });
});

test('le caractère interdit est signalé avant les _ seuls', () => {
  expect(checkNickname('_-_')).toStrictEqual({ error: 'CHARACTER' });
});

test('les espaces des bords sont retirés et ne comptent pas', () => {
  expect(checkNickname(`  ${'a'.repeat(24)}\n`)).toStrictEqual({ nickname: 'a'.repeat(24) });
  expect(checkNickname(' a ')).toStrictEqual({ error: 'LENGTH' });
  expect(checkNickname(`${' '.repeat(5_000)}Leo`)).toStrictEqual({ nickname: 'Leo' });
});

test('une lettre accentuée a une seule écriture et compte pour un caractère', () => {
  expect(checkNickname('Le\u0301o')).toStrictEqual({ nickname: 'L\u00E9o' });
  // Deux accents sur une même lettre : ễ s'écrit aussi en trois codes.
  expect(checkNickname('Nguye\u0302\u0303n')).toStrictEqual({ nickname: 'Nguy\u1EC5n' });
  // La corne de ơ et ư peut aussi être un code séparé.
  expect(checkNickname('Phu\u031Bo\u031Bng')).toStrictEqual({ nickname: 'Ph\u01B0\u01A1ng' });
  expect(checkNickname('Tho\u031B')).toStrictEqual({ nickname: 'Th\u01A1' });
  expect(checkNickname('e\u0301'.repeat(24))).toStrictEqual({ nickname: '\u00E9'.repeat(24) });
});

test.each([' Le\u0301o ', 'Nguye\u0302\u0303n', '_a', 'a'.repeat(24)])(
  'vérifier deux fois donne le même résultat : %j',
  (text) => {
    const first = checkNickname(text);
    expect('nickname' in first && checkNickname(first.nickname)).toStrictEqual(first);
  },
);

test('une longue suite d’accents empilés est refusée sans être normalisée', () => {
  // La normaliser prend plus de temps que le carré de sa longueur : plusieurs secondes ici.
  const text = `a${'\u0323\u0301'.repeat(50_000)}`;
  const start = Date.now();
  expect(checkNickname(text)).toStrictEqual({ error: 'CHARACTER' });
  expect(Date.now() - start).toBeLessThan(500);
});
