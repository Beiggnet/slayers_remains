import { randomInt } from 'node:crypto';

/** Sans I, L, O, 0 ni 1, qui se confondent à la lecture. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const MAX_ATTEMPTS = 10;

/**
 * Tire un code d'invitation libre. `drawInt(max)` renvoie un entier de 0 à `max - 1`, sans biais.
 */
export async function createInviteCode(
  isTaken: (code: string) => boolean | Promise<boolean>,
  drawInt: (max: number) => number = randomInt,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = Array.from({ length: CODE_LENGTH }, () =>
      ALPHABET.charAt(drawInt(ALPHABET.length)),
    ).join('');
    if (!(await isTaken(code))) {
      return code;
    }
  }
  throw new Error("Aucun code d'invitation libre.");
}
