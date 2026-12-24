import { describe, expect, it } from 'vitest';
import { IllegalPlayError, initGame, playRound } from '../src/index.js';
import { playGame } from './play-game.js';

describe('playRound', () => {
  it('donne 1 point à la plus haute valeur', () => {
    const { game, round } = playRound(initGame(), 'BEATER', 'BOOST');
    expect(round).toEqual({
      played: {
        PLAYER_1: { card: 'BEATER', finalValue: 7, isPowerCancelled: false },
        PLAYER_2: { card: 'BOOST', finalValue: 6, isPowerCancelled: false },
      },
      winner: 'PLAYER_1',
      reason: 'HIGHEST_VALUE',
      points: 1,
    });
    expect(game.players.PLAYER_1.score).toBe(1);
    expect(game.players.PLAYER_2.score).toBe(0);
  });

  it('peut faire gagner le deuxième joueur', () => {
    const { game, round } = playRound(initGame(), 'BOOST', 'BEATER');
    expect(round.winner).toBe('PLAYER_2');
    expect(game.players.PLAYER_1.score).toBe(0);
    expect(game.players.PLAYER_2.score).toBe(1);
  });

  it('ne donne aucun point à égalité, mais défausse les deux cartes', () => {
    const { game, round } = playRound(initGame(), 'BEATER', 'BEATER');
    expect(round).toMatchObject({ winner: null, points: 0 });
    for (const player of Object.values(game.players)) {
      expect(player.score).toBe(0);
      expect(player.hand).toHaveLength(6);
      expect(player.hand).not.toContain('BEATER');
    }
  });

  it('retire à chaque joueur la carte posée, et elle seule', () => {
    const { players } = playGame(['BEATER', 'BOOST']);
    expect(players.PLAYER_1.hand).toEqual([
      'REMOVAL',
      'REVEAL',
      'REVERSE',
      'DOUBLE',
      'CANCEL',
      'BOOST',
    ]);
    expect(players.PLAYER_2.hand).toEqual([
      'REMOVAL',
      'REVEAL',
      'REVERSE',
      'DOUBLE',
      'CANCEL',
      'BEATER',
    ]);
  });

  it("garde les manches dans l'ordre", () => {
    const first = playRound(initGame(), 'BEATER', 'BOOST');
    const second = playRound(first.game, 'BOOST', 'BEATER');
    expect(second.game.rounds).toEqual([first.round, second.round]);
  });

  it('ne modifie pas la partie reçue', () => {
    const game = initGame();
    playRound(game, 'BEATER', 'BOOST');
    expect(game).toEqual(initGame());
  });

  it('refuse une carte déjà jouée, pour chacun des joueurs', () => {
    const game = playGame(['BEATER', 'BOOST']);
    const refusal = new IllegalPlayError('CARD_NOT_IN_HAND');
    expect(() => playRound(game, 'BEATER', 'BEATER')).toThrow(refusal);
    expect(() => playRound(game, 'BOOST', 'BOOST')).toThrow(refusal);
  });
});
