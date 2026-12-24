import { randomInt } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { createInviteCode } from './invite-code.js';

// Vrai tirage, mais dont les appels sont enregistrés.
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: vi.fn((max: number) => actual.randomInt(max)) };
});

const isFree = () => false;

/** Tirage qui donne les valeurs fournies, dans l'ordre. */
function drawFrom(values: number[]): (max: number) => number {
  const remaining = [...values];
  return () => remaining.shift() ?? 0;
}

test('chaque caractère vient du tirage, sans caractère ambigu', async () => {
  const drawInt = vi.fn((max: number) => max - 1);

  expect(await createInviteCode(isFree, () => 0)).toBe('AAAAAA');
  expect(await createInviteCode(isFree, drawInt)).toBe('999999');
  // 23 lettres (sans I, L ni O) et 8 chiffres (sans 0 ni 1).
  expect(drawInt.mock.calls).toEqual(Array.from({ length: 6 }, () => [31]));

  const all = await Promise.all(
    Array.from({ length: 31 }, (_, index) => createInviteCode(isFree, () => index)),
  );
  expect(all.map((code) => code[0]).join('')).toBe('ABCDEFGHJKMNPQRSTUVWXYZ23456789');
});

test('un code déjà pris est remplacé par un autre', async () => {
  const drawInt = drawFrom([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  const isTaken = vi.fn((code: string) => Promise.resolve(code === 'AAAAAA'));

  expect(await createInviteCode(isTaken, drawInt)).toBe('BBBBBB');
  expect(isTaken.mock.calls).toEqual([['AAAAAA'], ['BBBBBB']]);
});

test("le nombre d'essais est limité", async () => {
  const isTaken = vi.fn(() => true);

  await expect(createInviteCode(isTaken)).rejects.toThrow("Aucun code d'invitation libre.");
  expect(isTaken).toHaveBeenCalledTimes(10);
});

test('le tirage par défaut donne des codes différents et bien formés', async () => {
  const codes = await Promise.all(Array.from({ length: 200 }, () => createInviteCode(isFree)));

  codes.forEach((code) => expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/));
  expect(new Set(codes).size).toBeGreaterThan(190);
});

test('le tirage par défaut est randomInt de node:crypto', async () => {
  const { mock } = vi.mocked(randomInt).mockClear();
  const code = await createInviteCode(isFree);

  expect(mock.calls).toEqual(Array.from({ length: 6 }, () => [31]));
  const drawn = mock.results.map(({ value }) => Number(value));
  expect(await createInviteCode(isFree, drawFrom(drawn))).toBe(code);
});
