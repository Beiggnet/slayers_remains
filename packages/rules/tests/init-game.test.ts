import { describe, expect, it } from 'vitest';
import { initGame } from '../src/index.js';

describe('initGame', () => {
  it.each(['PLAYER_1', 'PLAYER_2'] as const)('donne les 7 cartes à %s', (slot) => {
    expect(initGame().players[slot].hand).toEqual([
      'REMOVAL',
      'REVEAL',
      'REVERSE',
      'DOUBLE',
      'CANCEL',
      'BOOST',
      'BEATER',
    ]);
  });

  it.each(['PLAYER_1', 'PLAYER_2'] as const)(
    'démarre %s sans point ni effet en attente',
    (slot) => {
      expect(initGame().players[slot]).toMatchObject({
        score: 0,
        hasBoost: false,
        seesOpponentCard: false,
      });
    },
  );

  it('commence sans manche jouée et sans résultat', () => {
    const game = initGame();
    expect(game.rounds).toEqual([]);
    expect(game.outcome).toBeNull();
  });
});
