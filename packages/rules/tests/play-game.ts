import type { Card } from '@slayers-remains/shared';
import { initGame, playRound, type GameState } from '../src/index.js';

/** Enchaîne des manches depuis une partie neuve. Chaque paire contient la carte de chaque joueur. */
export function playGame(...rounds: readonly (readonly [Card, Card])[]): GameState {
  return rounds.reduce((game, [card1, card2]) => playRound(game, card1, card2).game, initGame());
}
