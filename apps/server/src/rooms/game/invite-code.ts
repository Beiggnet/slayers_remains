import { randomInt } from 'node:crypto';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from '@slayers-remains/shared';

const MAX_ATTEMPTS = 10;

/**
 * Tire un code d'invitation libre. `drawInt(max)` renvoie un entier de 0 à `max - 1`, sans biais.
 */
export async function createInviteCode(
  isTaken: (code: string) => boolean | Promise<boolean>,
  drawInt: (max: number) => number = randomInt,
): Promise<string> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = Array.from({ length: INVITE_CODE_LENGTH }, () =>
      INVITE_CODE_ALPHABET.charAt(drawInt(INVITE_CODE_ALPHABET.length)),
    ).join('');
    if (!(await isTaken(code))) {
      return code;
    }
  }
  throw new Error("Aucun code d'invitation libre.");
}
