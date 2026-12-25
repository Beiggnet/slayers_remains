import { checkNickname } from '@slayers-remains/shared';

const STORAGE_KEY = 'slayers-remains:nickname';

/** Dernier pseudo utilisé. Vide s'il n'y en a pas, s'il est abîmé ou si le stockage est bloqué. */
export function readNickname(): string {
  try {
    const check = checkNickname(window.localStorage.getItem(STORAGE_KEY) ?? '');
    return 'nickname' in check ? check.nickname : '';
  } catch {
    return '';
  }
}

/** `nickname` doit déjà être vérifié. */
export function saveNickname(nickname: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, nickname);
  } catch {
    // Stockage bloqué : le champ garde son texte jusqu'au rafraîchissement.
  }
}
