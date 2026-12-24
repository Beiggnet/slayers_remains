export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 24;

export type NicknameError = 'EMPTY' | 'CHARACTER' | 'ONLY_UNDERSCORES' | 'LENGTH';
export type NicknameCheck = { nickname: string } | { error: NicknameError };

/**
 * Chiffres, `_` et lettres latines, accents compris. × (D7) et ÷ (F7) sont sautés. De la
 * zone 0180-01FF, seuls Ơ, ơ, Ư et ư sont admis, pour le vietnamien. Les autres alphabets sont
 * absents : certaines de leurs lettres imitent les nôtres.
 */
const ALLOWED_CHARACTERS =
  /^[0-9A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017E\u01A0\u01A1\u01AF\u01B0\u0218-\u021B\u1E00-\u1EFF]+$/;

/**
 * Au-delà, le texte est refusé sans être normalisé : une longue suite d'accents empilés bloquerait le
 * serveur pendant plusieurs secondes.
 */
const NORMALIZABLE_LENGTH = 1000;

/**
 * Retire les espaces des bords, puis vérifie dans l'ordre EMPTY, CHARACTER, ONLY_UNDERSCORES, LENGTH.
 * Rien d'autre n'est corrigé. La forme NFC donne une seule écriture à « é », qui peut aussi arriver
 * en deux codes.
 */
export function checkNickname(text: string): NicknameCheck {
  const trimmed = text.trim();
  const nickname = trimmed.length > NORMALIZABLE_LENGTH ? trimmed : trimmed.normalize('NFC');

  if (nickname === '') {
    return { error: 'EMPTY' };
  }
  if (!ALLOWED_CHARACTERS.test(nickname)) {
    return { error: 'CHARACTER' };
  }
  if (/^_+$/.test(nickname)) {
    return { error: 'ONLY_UNDERSCORES' };
  }
  if (nickname.length < NICKNAME_MIN_LENGTH || nickname.length > NICKNAME_MAX_LENGTH) {
    return { error: 'LENGTH' };
  }
  return { nickname };
}
