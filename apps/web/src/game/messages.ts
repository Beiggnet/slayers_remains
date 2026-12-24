import { INVITE_CODE_LENGTH } from '@slayers-remains/shared';
import type { Notice } from './game-session';
import type { InviteCodeError } from './invite-code';

const NOTICES: Record<Notice, string> = {
  NOT_FOUND: 'Aucune partie ne correspond à ce code. Vérifie-le ou demandes-en un nouveau.',
  FULL: 'Cette partie est déjà complète.',
  UNREACHABLE: 'Le serveur ne répond pas. Vérifie ta connexion, puis réessaie.',
  UNSUPPORTED: 'Ce navigateur ne permet pas de jouer. Mets-le à jour ou essaie avec un autre.',
  EXPIRED: 'Cette partie est terminée ou a expiré.',
  SEAT_LOST: "Ta place a été prise par quelqu'un d'autre.",
  ROOM_CLOSED: "Le créateur n'est pas revenu. La partie est fermée.",
  REPLACED: 'Ta partie est maintenant ouverte dans un autre onglet.',
};

export function noticeText(notice: Notice, canResume: boolean): string {
  const text = NOTICES[notice];
  // Le joueur a peut-être saisi le code de sa propre partie.
  return notice === 'FULL' && canResume
    ? `${text} Si c'est la tienne, utilise « Reprendre la partie ».`
    : text;
}

export const INVITE_CODE_ERRORS: Record<InviteCodeError, string> = {
  EMPTY: "Saisis le code d'invitation.",
  LENGTH: `Le code contient ${INVITE_CODE_LENGTH} caractères.`,
  CONFUSING: 'Le code ne contient jamais I, L, O, 0 ni 1. Vérifie-le.',
  CHARACTER: 'Le code ne contient que des lettres et des chiffres.',
};
