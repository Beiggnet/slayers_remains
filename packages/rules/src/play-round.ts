import type { Card } from '@slayers-remains/shared';
import { CARD_VALUES } from './card-values.js';
import { IllegalPlayError } from './errors.js';
import {
  findRemovalWinner,
  isPowerCancelled,
  isRoundReversed,
  pointsForWinningCard,
} from './powers.js';
import type {
  GameOutcome,
  GameState,
  PlayedCard,
  PlayerSlot,
  PlayerState,
  RoundResult,
} from './types.js';

const WINNING_SCORE = 4;

/** Joue une manche et renvoie la partie mise à jour, sans modifier celle reçue. */
export function playRound(
  game: GameState,
  card1: Card,
  card2: Card,
): { readonly game: GameState; readonly round: RoundResult } {
  assertLegalPlay(game, card1, card2);

  const round = resolveRound(card1, card2);
  const players = {
    PLAYER_1: updatePlayer(game.players.PLAYER_1, card1, pointsFor('PLAYER_1', round)),
    PLAYER_2: updatePlayer(game.players.PLAYER_2, card2, pointsFor('PLAYER_2', round)),
  };

  return {
    game: { players, rounds: [...game.rounds, round], outcome: findOutcome(round, players) },
    round,
  };
}

function assertLegalPlay(game: GameState, card1: Card, card2: Card): void {
  if (game.outcome !== null) {
    throw new IllegalPlayError('GAME_OVER');
  }
  const { PLAYER_1, PLAYER_2 } = game.players;
  if (!PLAYER_1.hand.includes(card1) || !PLAYER_2.hand.includes(card2)) {
    throw new IllegalPlayError('CARD_NOT_IN_HAND');
  }
}

function resolveRound(card1: Card, card2: Card): RoundResult {
  const played = {
    PLAYER_1: toPlayedCard(card1, card2),
    PLAYER_2: toPlayedCard(card2, card1),
  };

  const removalWinner = findRemovalWinner(played);
  if (removalWinner !== null) {
    return { played, winner: removalWinner, points: 0 };
  }

  const winner = findWinnerByValue(played);
  return { played, winner, points: winner === null ? 0 : pointsForWinningCard(played[winner]) };
}

function toPlayedCard(card: Card, oppositeCard: Card): PlayedCard {
  return {
    card,
    finalValue: CARD_VALUES[card],
    isPowerCancelled: isPowerCancelled(card, oppositeCard),
  };
}

function findWinnerByValue(played: RoundResult['played']): PlayerSlot | null {
  const value1 = played.PLAYER_1.finalValue;
  const value2 = played.PLAYER_2.finalValue;
  // Échanger les deux valeurs donne la victoire à la plus petite.
  return isRoundReversed(played) ? compareValues(value2, value1) : compareValues(value1, value2);
}

/** Place du nombre le plus élevé, ou `null` à égalité. */
function compareValues(value1: number, value2: number): PlayerSlot | null {
  if (value1 === value2) {
    return null;
  }
  return value1 > value2 ? 'PLAYER_1' : 'PLAYER_2';
}

function pointsFor(slot: PlayerSlot, round: RoundResult): number {
  return round.winner === slot ? round.points : 0;
}

function updatePlayer(player: PlayerState, playedCard: Card, points: number): PlayerState {
  return {
    ...player,
    hand: player.hand.filter((card) => card !== playedCard),
    score: player.score + points,
  };
}

function findOutcome(
  round: RoundResult,
  { PLAYER_1, PLAYER_2 }: GameState['players'],
): GameOutcome | null {
  const removalWinner = findRemovalWinner(round.played);
  if (removalWinner !== null) {
    return { winner: removalWinner, reason: 'REMOVAL' };
  }
  const leader = compareValues(PLAYER_1.score, PLAYER_2.score);
  if (Math.max(PLAYER_1.score, PLAYER_2.score) >= WINNING_SCORE) {
    return { winner: leader, reason: 'SCORE' };
  }
  // Les deux joueurs posent une carte par manche : leurs mains se vident ensemble.
  if (PLAYER_1.hand.length === 0) {
    return { winner: leader, reason: 'NO_CARDS_LEFT' };
  }
  return null;
}
