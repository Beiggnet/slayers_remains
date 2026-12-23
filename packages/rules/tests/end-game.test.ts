import { describe, expect, it } from 'vitest';
import { IllegalPlayError, playRound } from '../src/index.js';
import { playGame } from './play-game.js';

describe('fin de partie', () => {
  it('continue à 3 points, puis se termine à 4', () => {
    const game = playGame(['BEATER', 'BOOST'], ['BOOST', 'CANCEL'], ['CANCEL', 'DOUBLE']);
    expect(game.players.PLAYER_1.score).toBe(3);
    expect(game.outcome).toBeNull();

    const end = playRound(game, 'DOUBLE', 'REVEAL').game;
    expect(end.players.PLAYER_1.score).toBe(4);
    expect(end.outcome).toEqual({ winner: 'PLAYER_1', reason: 'SCORE' });
  });

  it('donne la victoire au plus haut score quand les mains sont vides', () => {
    const game = playGame(
      ['BOOST', 'BEATER'],
      ['CANCEL', 'BOOST'],
      ['BEATER', 'CANCEL'],
      ['DOUBLE', 'DOUBLE'],
      ['REVERSE', 'REVERSE'],
      ['REVEAL', 'REVEAL'],
      ['REMOVAL', 'REMOVAL'],
    );
    expect(game.players.PLAYER_2.score).toBe(2);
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

  it('refuse de jouer après la fin', () => {
    const game = playGame(
      ['BEATER', 'BOOST'],
      ['BOOST', 'CANCEL'],
      ['CANCEL', 'DOUBLE'],
      ['DOUBLE', 'REVEAL'],
    );
    expect(() => playRound(game, 'REVERSE', 'REVERSE')).toThrow(new IllegalPlayError('GAME_OVER'));
  });
});
