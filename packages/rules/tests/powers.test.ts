import type { Card } from '@slayers-remains/shared';
import { describe, expect, it } from 'vitest';
import { initGame, playRound } from '../src/index.js';
import { playGame } from './play-game.js';

function playFirstRound(card1: Card, card2: Card) {
  return playRound(initGame(), card1, card2);
}

describe('REMOVAL', () => {
  it.each([
    ['REMOVAL', 'BEATER', 'PLAYER_1'],
    ['BEATER', 'REMOVAL', 'PLAYER_2'],
  ] as const)(
    '%s contre %s : %s gagne la partie, sans marquer de point',
    (card1, card2, winner) => {
      const { game, round } = playFirstRound(card1, card2);
      expect(round).toMatchObject({ winner, points: 0 });
      expect(game.outcome).toEqual({ winner, reason: 'REMOVAL' });
      expect(game.players.PLAYER_1.score).toBe(0);
      expect(game.players.PLAYER_2.score).toBe(0);
    },
  );

  it("l'emporte même si l'adversaire mène aux points", () => {
    const game = playGame(['REVEAL', 'DOUBLE'], ['REMOVAL', 'BEATER']);
    expect(game.players.PLAYER_2.score).toBe(2);
    expect(game.outcome).toEqual({ winner: 'PLAYER_1', reason: 'REMOVAL' });
  });

  it('ne vaut que 1 contre une autre carte', () => {
    const { game, round } = playFirstRound('REMOVAL', 'REVEAL');
    expect(round.winner).toBe('PLAYER_2');
    expect(game.outcome).toBeNull();
  });
});

describe('REVERSE', () => {
  it('donne la manche à la plus petite valeur, quel que soit le joueur qui le pose', () => {
    expect(playFirstRound('REVERSE', 'BEATER').round.winner).toBe('PLAYER_1');
    expect(playFirstRound('BEATER', 'REVERSE').round.winner).toBe('PLAYER_2');
  });

  it('fait perdre son propre joueur face à une valeur plus petite', () => {
    expect(playFirstRound('REVERSE', 'REVEAL').round.winner).toBe('PLAYER_2');
  });

  it('laisse une égalité entre deux REVERSE', () => {
    expect(playFirstRound('REVERSE', 'REVERSE').round).toMatchObject({ winner: null, points: 0 });
  });
});

describe('DOUBLE', () => {
  it("rapporte 2 points s'il gagne", () => {
    const { game, round } = playFirstRound('DOUBLE', 'REVEAL');
    expect(round).toMatchObject({ winner: 'PLAYER_1', points: 2 });
    expect(game.players.PLAYER_1.score).toBe(2);
  });

  it("ne rapporte rien s'il perd, et ne double pas les points de l'adversaire", () => {
    expect(playFirstRound('DOUBLE', 'BEATER').round).toMatchObject({
      winner: 'PLAYER_2',
      points: 1,
    });
  });

  it('ne rapporte rien à égalité', () => {
    expect(playFirstRound('DOUBLE', 'DOUBLE').round).toMatchObject({ winner: null, points: 0 });
  });
});

describe('CANCEL', () => {
  it('annule REVERSE : la plus haute valeur gagne', () => {
    const { round } = playFirstRound('CANCEL', 'REVERSE');
    expect(round.winner).toBe('PLAYER_1');
    expect(round.played.PLAYER_2.isPowerCancelled).toBe(true);
    expect(round.played.PLAYER_1.isPowerCancelled).toBe(false);
  });

  it("n'annule rien face à BEATER, qui n'a pas de pouvoir", () => {
    const { round } = playFirstRound('CANCEL', 'BEATER');
    expect(round.winner).toBe('PLAYER_2');
    expect(round.played.PLAYER_2.isPowerCancelled).toBe(false);
  });
});
