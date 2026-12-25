import { CARD_VALUES, type Card } from '@slayers-remains/shared';
import { IllegalPlayError } from './errors.js';
import {
  findRemovalWinner,
  isPowerCancelled,
  isRoundReversed,
  pointsForWinningCard,
  preparesBoost,
  preparesReveal,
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
const BOOST_BONUS = 2;

/** Joue une manche et renvoie la partie mise à jour, sans modifier celle reçue. */
export function playRound(
  game: GameState,
  card1: Card,
  card2: Card,
): { readonly game: GameState; readonly round: RoundResult } {
  assertLegalPlay(game, card1, card2);

  const round = resolveRound(game.players, card1, card2);
  const { PLAYER_1, PLAYER_2 } = round.played;
  const players = {
    PLAYER_1: {
      ...updateHandAndScore('PLAYER_1', game, round),
      hasBoost: preparesBoost(PLAYER_1),
      seesOpponentCard: preparesReveal(PLAYER_1, PLAYER_2),
    },
    PLAYER_2: {
      ...updateHandAndScore('PLAYER_2', game, round),
      hasBoost: preparesBoost(PLAYER_2),
      seesOpponentCard: preparesReveal(PLAYER_2, PLAYER_1),
    },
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

function resolveRound(
  { PLAYER_1, PLAYER_2 }: GameState['players'],
  card1: Card,
  card2: Card,
): RoundResult {
  const played = {
    PLAYER_1: toPlayedCard(PLAYER_1, card1, card2),
    PLAYER_2: toPlayedCard(PLAYER_2, card2, card1),
  };

  const removalWinner = findRemovalWinner(played);
  if (removalWinner !== null) {
    return { played, winner: removalWinner, reason: 'REMOVAL', points: 0 };
  }

  const winner = findWinnerByValue(played);
  if (winner === null) {
    return { played, winner, reason: 'TIE', points: 0 };
  }
  return {
    played,
    winner,
    reason: isRoundReversed(played) ? 'LOWEST_VALUE' : 'HIGHEST_VALUE',
    points: pointsForWinningCard(played[winner]),
  };
}

function toPlayedCard(player: PlayerState, card: Card, oppositeCard: Card): PlayedCard {
  return {
    card,
    finalValue: CARD_VALUES[card] + (player.hasBoost ? BOOST_BONUS : 0),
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

function updateHandAndScore(
  slot: PlayerSlot,
  game: GameState,
  round: RoundResult,
): Pick<PlayerState, 'hand' | 'score'> {
  const { hand, score } = game.players[slot];
  return {
    hand: hand.filter((card) => card !== round.played[slot].card),
    score: round.winner === slot ? score + round.points : score,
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
