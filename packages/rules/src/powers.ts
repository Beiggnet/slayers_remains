import type { Card } from '@slayers-remains/shared';
import type { PlayedCard, PlayerSlot, RoundResult } from './types.js';

type PlayedCards = RoundResult['played'];

/** CANCEL annule le pouvoir de la carte d'en face. BEATER n'en a pas. */
export function isPowerCancelled(card: Card, oppositeCard: Card): boolean {
  return oppositeCard === 'CANCEL' && card !== 'BEATER';
}

/** Place du joueur dont la carte REMOVAL affronte BEATER, ou `null` si ce duel n'a pas lieu. */
export function findRemovalWinner({ PLAYER_1, PLAYER_2 }: PlayedCards): PlayerSlot | null {
  if (PLAYER_1.card === 'REMOVAL' && PLAYER_2.card === 'BEATER') {
    return 'PLAYER_1';
  }
  if (PLAYER_2.card === 'REMOVAL' && PLAYER_1.card === 'BEATER') {
    return 'PLAYER_2';
  }
  return null;
}

/** Vrai si la plus petite valeur gagne. Deux cartes REVERSE n'inversent la manche qu'une fois. */
export function isRoundReversed({ PLAYER_1, PLAYER_2 }: PlayedCards): boolean {
  return hasActivePower(PLAYER_1, 'REVERSE') || hasActivePower(PLAYER_2, 'REVERSE');
}

/** Points rapportés par la carte qui gagne la manche. */
export function pointsForWinningCard(played: PlayedCard): number {
  return hasActivePower(played, 'DOUBLE') ? 2 : 1;
}

function hasActivePower(played: PlayedCard, power: Card): boolean {
  return played.card === power && !played.isPowerCancelled;
}
