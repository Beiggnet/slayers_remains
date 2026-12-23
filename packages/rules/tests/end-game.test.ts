import { describe, expect, it } from 'vitest';
import { IllegalPlayError, playRound } from '../src/index.js';
import { playGame } from './play-game.js';

describe('fin de partie', () => {
  it('continue à 3 points, puis se termine à 4', () => {
    const game = playGame(['BEATER', 'DOUBLE'], ['CANCEL', 'REVERSE'], ['REVEAL', 'REMOVAL']);
    expect(game.players.PLAYER_1.score).toBe(3);
    expect(game.outcome).toBeNull();

    const end = playRound(game, 'BOOST', 'CANCEL').game;
    expect(end.players.PLAYER_1.score).toBe(4);
    expect(end.outcome).toEqual({ winner: 'PLAYER_1', reason: 'SCORE' });
  });

  it('se termine à 5 points quand DOUBLE gagne à 3', () => {
    const game = playGame(
      ['BEATER', 'DOUBLE'],
      ['CANCEL', 'REVERSE'],
      ['REVEAL', 'REMOVAL'],
      ['DOUBLE', 'REVEAL'],
    );
    expect(game.players.PLAYER_1.score).toBe(5);
    expect(game.outcome).toEqual({ winner: 'PLAYER_1', reason: 'SCORE' });
  });

  it('donne la victoire au plus haut score quand les mains sont vides', () => {
    const game = playGame(
      ['REVEAL', 'DOUBLE'],
      ['DOUBLE', 'BEATER'],
      ['BEATER', 'REVEAL'],
      ['REMOVAL', 'REMOVAL'],
      ['REVERSE', 'REVERSE'],
      ['CANCEL', 'CANCEL'],
      ['BOOST', 'BOOST'],
    );
    expect(game.players.PLAYER_1.score).toBe(1);
    expect(game.players.PLAYER_2.score).toBe(3);
    expect(game.outcome).toEqual({ winner: 'PLAYER_2', reason: 'NO_CARDS_LEFT' });
  });

  it('déclare un match nul quand les mains sont vides et les scores égaux', () => {
    const game = playGame(
      ['BEATER', 'BEATER'],
      ['BOOST', 'BOOST'],
      ['CANCEL', 'CANCEL'],
      ['DOUBLE', 'DOUBLE'],
      ['REVERSE', 'REVERSE'],
      ['REVEAL', 'REVEAL'],
      ['REMOVAL', 'REMOVAL'],
    );
    expect(game.outcome).toEqual({ winner: null, reason: 'NO_CARDS_LEFT' });
  });

  it.each([
    ['le score', playGame(['BEATER', 'DOUBLE'], ['CANCEL', 'REVERSE'], ['DOUBLE', 'REVEAL'])],
    ['REMOVAL', playGame(['REMOVAL', 'BEATER'])],
  ])('refuse de jouer après une fin par %s', (_reason, game) => {
    expect(() => playRound(game, 'BOOST', 'BOOST')).toThrow(new IllegalPlayError('GAME_OVER'));
  });
});
