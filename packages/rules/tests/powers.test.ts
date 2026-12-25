import type { Card } from '@slayers-remains/shared';
import { describe, expect, it } from 'vitest';
import { initGame, playRound, type GameState } from '../src/index.js';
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

describe('BOOST', () => {
  it("ajoute 2 à la carte suivante, même s'il a perdu sa manche", () => {
    const { round } = playRound(playGame(['BOOST', 'BEATER']), 'CANCEL', 'BOOST');
    expect(round.played.PLAYER_1.finalValue).toBe(7);
    expect(round.played.PLAYER_2.finalValue).toBe(6);
    expect(round.winner).toBe('PLAYER_1');
  });

  it('ne sert que pour une carte', () => {
    const game = playGame(['BOOST', 'BEATER'], ['CANCEL', 'REVEAL']);
    expect(playRound(game, 'DOUBLE', 'REVERSE').round.played.PLAYER_1.finalValue).toBe(4);
  });

  it('ne donne aucun bonus si CANCEL était en face', () => {
    const game = playGame(['BOOST', 'CANCEL']);
    expect(playRound(game, 'BEATER', 'REVEAL').round.played.PLAYER_1.finalValue).toBe(7);
  });

  it('garde un bonus déjà acquis face à CANCEL', () => {
    const { round } = playRound(playGame(['BOOST', 'BEATER']), 'DOUBLE', 'CANCEL');
    expect(round.played.PLAYER_1).toEqual({
      card: 'DOUBLE',
      finalValue: 6,
      isPowerCancelled: true,
    });
    expect(round).toMatchObject({ winner: 'PLAYER_1', points: 1 });
  });

  it('ne protège pas BEATER de REMOVAL, même à 9', () => {
    const { game, round } = playRound(playGame(['REVEAL', 'BOOST']), 'REMOVAL', 'BEATER');
    expect(round.played.PLAYER_2.finalValue).toBe(9);
    expect(game.outcome).toEqual({ winner: 'PLAYER_1', reason: 'REMOVAL' });
  });

  it('est un handicap quand la manche est inversée', () => {
    const game = playGame(['BOOST', 'BEATER']);
    expect(playRound(game, 'REVERSE', 'DOUBLE').round.winner).toBe('PLAYER_2');
  });

  it("n'inverse la manche qu'une fois entre deux REVERSE : 3 bat 5", () => {
    const { round } = playRound(playGame(['BOOST', 'BEATER']), 'REVERSE', 'REVERSE');
    expect(round.played.PLAYER_1.finalValue).toBe(5);
    expect(round.winner).toBe('PLAYER_2');
  });
});

describe('raison de la manche avec un bonus de BOOST', () => {
  it('REVERSE annulé par CANCEL : la plus haute valeur gagne, même avec le bonus', () => {
    // CANCEL à 7 contre REVERSE à 3.
    const first = playRound(playGame(['BOOST', 'BEATER']), 'CANCEL', 'REVERSE').round;
    expect(first).toMatchObject({ winner: 'PLAYER_1', reason: 'HIGHEST_VALUE', points: 1 });

    const second = playRound(playGame(['BEATER', 'BOOST']), 'REVERSE', 'CANCEL').round;
    expect(second).toMatchObject({ winner: 'PLAYER_2', reason: 'HIGHEST_VALUE', points: 1 });
  });

  it('deux REVERSE, un seul bonus : la plus petite valeur gagne', () => {
    const first = playRound(playGame(['BOOST', 'BEATER']), 'REVERSE', 'REVERSE').round;
    expect(first).toMatchObject({ winner: 'PLAYER_2', reason: 'LOWEST_VALUE', points: 1 });

    const second = playRound(playGame(['BEATER', 'BOOST']), 'REVERSE', 'REVERSE').round;
    expect(second).toMatchObject({ winner: 'PLAYER_1', reason: 'LOWEST_VALUE', points: 1 });
  });

  it('égalité créée par le bonus : personne ne marque, même avec DOUBLE', () => {
    const { game, round } = playRound(playGame(['BOOST', 'BEATER']), 'DOUBLE', 'BOOST');
    expect(round.played.PLAYER_1.finalValue).toBe(6);
    expect(round.played.PLAYER_2.finalValue).toBe(6);
    expect(round).toMatchObject({ winner: null, reason: 'TIE', points: 0 });
    expect(game.players.PLAYER_1.score).toBe(0);
    // Le point de la première manche, gagnée par BEATER.
    expect(game.players.PLAYER_2.score).toBe(1);
  });

  it('égalité dans une manche inversée : la raison reste TIE', () => {
    // REMOVAL à 3 contre REVERSE à 3, dont le pouvoir est actif.
    const { round } = playRound(playGame(['BOOST', 'BEATER']), 'REMOVAL', 'REVERSE');
    expect(round.played.PLAYER_1.finalValue).toBe(3);
    expect(round.played.PLAYER_2).toEqual({
      card: 'REVERSE',
      finalValue: 3,
      isPowerCancelled: false,
    });
    expect(round).toMatchObject({ winner: null, reason: 'TIE', points: 0 });
  });

  it('REMOVAL contre BEATER à 9 : la raison reste REMOVAL', () => {
    const { round } = playRound(playGame(['REVEAL', 'BOOST']), 'REMOVAL', 'BEATER');
    expect(round).toMatchObject({ winner: 'PLAYER_1', reason: 'REMOVAL', points: 0 });
  });
});

describe('REVEAL', () => {
  function whoSeesOpponentCard({ players: { PLAYER_1, PLAYER_2 } }: GameState) {
    return [PLAYER_1.seesOpponentCard, PLAYER_2.seesOpponentCard];
  }

  it("montre la prochaine carte adverse à celui qui l'a posé, même s'il a perdu", () => {
    expect(whoSeesOpponentCard(playGame(['REVEAL', 'BOOST']))).toEqual([true, false]);
    expect(whoSeesOpponentCard(playGame(['BOOST', 'REVEAL']))).toEqual([false, true]);
  });

  it("ne dure qu'une manche", () => {
    expect(whoSeesOpponentCard(playGame(['REVEAL', 'BOOST'], ['DOUBLE', 'REVERSE']))).toEqual([
      false,
      false,
    ]);
  });

  it('ne montre rien si les deux joueurs le posent en même temps', () => {
    expect(whoSeesOpponentCard(playGame(['REVEAL', 'REVEAL']))).toEqual([false, false]);
  });

  it('ne montre rien si CANCEL était en face', () => {
    expect(whoSeesOpponentCard(playGame(['REVEAL', 'CANCEL']))).toEqual([false, false]);
    expect(whoSeesOpponentCard(playGame(['CANCEL', 'REVEAL']))).toEqual([false, false]);
  });
});
