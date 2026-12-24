import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from '@slayers-remains/shared';

export type InviteCodeError = 'EMPTY' | 'LENGTH' | 'CONFUSING' | 'CHARACTER';
export type InviteCodeCheck = { code: string } | { error: InviteCodeError };

/** Nettoie puis vérifie un code tapé ou collé, avec ou sans espaces et tirets. */
export function checkInviteCode(text: string): InviteCodeCheck {
  // \p{Pd} : tous les tirets, car un téléphone peut remplacer « - » par un tiret long.
  const code = text.replace(/[\s\p{Pd}]/gu, '').toUpperCase();

  if (code === '') return { error: 'EMPTY' };
  if (code.length !== INVITE_CODE_LENGTH) return { error: 'LENGTH' };
  if (/[ILO01]/.test(code)) return { error: 'CONFUSING' };
  if (!isInviteCode(code)) return { error: 'CHARACTER' };
  return { code };
}

/** Vrai pour un code déjà propre, tel que le serveur l'envoie. */
export function isInviteCode(code: string): boolean {
  return (
    code.length === INVITE_CODE_LENGTH &&
    [...code].every((character) => INVITE_CODE_ALPHABET.includes(character))
  );
}
