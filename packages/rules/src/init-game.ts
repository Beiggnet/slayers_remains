import { CARDS } from '@slayers-remains/shared';
import type { GameState, PlayerState } from './types.js';

const INITIAL_PLAYER: PlayerState = {
  hand: CARDS,
  score: 0,
  hasBoost: false,
  seesOpponentCard: false,
};

/** Prépare une partie neuve : mêmes cartes, aucun point et aucun effet en attente. */
export function initGame(): GameState {
  return {
    players: { PLAYER_1: INITIAL_PLAYER, PLAYER_2: INITIAL_PLAYER },
    rounds: [],
    outcome: null,
  };
}
