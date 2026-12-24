import { expect, test } from 'vitest';
import { checkInviteCode, isInviteCode } from './invite-code';

test.each(['K7M2QX', 'k7m2qx', 'k7m-2qx', ' K7M 2QX ', 'K7M–2QX', 'K7M—2QX', '\tk7m\u00a02qx\n'])(
  '%j donne K7M2QX',
  (text) => {
    expect(checkInviteCode(text)).toEqual({ code: 'K7M2QX' });
  },
);

test.each(['', '   ', ' - '])('%j est vide', (text) => {
  expect(checkInviteCode(text)).toEqual({ error: 'EMPTY' });
});

test.each(['K7M2Q', 'K7M2QXA'])('%s a une mauvaise longueur', (text) => {
  expect(checkInviteCode(text)).toEqual({ error: 'LENGTH' });
});

test.each(['I', 'L', 'O', '0', '1', 'i', 'l', 'o'])('%s se confond avec un autre', (character) => {
  expect(checkInviteCode(`K7M2Q${character}`)).toEqual({ error: 'CONFUSING' });
});

test.each(['é', '/', '?', '.', '%'])('%s est refusé', (character) => {
  expect(checkInviteCode(`K7M2Q${character}`)).toEqual({ error: 'CHARACTER' });
});

test('un code enregistré doit déjà être propre', () => {
  expect(isInviteCode('K7M2QX')).toBe(true);
  for (const code of ['k7m2qx', 'K7M-2QX', 'K7M2Q', 'K7M2Q0', '']) {
    expect(isInviteCode(code)).toBe(false);
  }
});
