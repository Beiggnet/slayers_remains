import { expect, expectTypeOf, test } from 'vitest';
import type { Card } from './cards.js';
import type {
  FinishedGameView,
  GameResult,
  GameView,
  PendingGameView,
  PlayerSlot,
  PlayerView,
  PrivateView,
  RevealedRound,
  RevealingGameView,
  SettledRound,
} from './game.js';
import { ROOM_CLOSED_CODE, SEAT_REPLACED_CODE } from './game.js';

test('les deux codes de fermeture sont fixes et distincts', () => {
  // Le client s'arrête sur les deux, mais n'affiche pas le même message.
  expect(SEAT_REPLACED_CODE).toBe(4100);
  expect(ROOM_CLOSED_CODE).toBe(4101);
});

// Les tests suivants ne vérifient que des types : seul `pnpm typecheck` peut les faire échouer. Ils
// réussissent toujours pendant `pnpm test`.
//
// Pour remplacer un champ `never`, il faut d'abord le retirer avec Omit. Avec
// `PlayerView & { hasBoost: boolean }`, TypeScript peut réduire le tout à `never`, et le test ne
// vérifierait plus rien.

test('les cartes de la manche en cours ne sont permises que pendant la révélation', () => {
  type PendingWithCards = Omit<PendingGameView, 'revealedRound'> & { revealedRound: RevealedRound };
  type FinishedWithCards = Omit<FinishedGameView, 'revealedRound'> & {
    revealedRound: RevealedRound;
  };

  expectTypeOf<PendingWithCards>().not.toExtend<GameView>();
  expectTypeOf<FinishedWithCards>().not.toExtend<GameView>();
});

test('une partie en cours ne donne pas de résultat', () => {
  type PendingWithResult = Omit<PendingGameView, 'result'> & { result: GameResult };

  expectTypeOf<PendingWithResult>().not.toExtend<GameView>();
});

test('la révélation ne donne pas encore le résultat', () => {
  type RevealingWithResult = Omit<RevealingGameView, 'result'> & { result: GameResult };

  expectTypeOf<RevealingWithResult>().not.toExtend<GameView>();
});

test('la révélation a toujours ses cartes et la fin a toujours son résultat', () => {
  expectTypeOf<Omit<RevealingGameView, 'revealedRound'>>().not.toExtend<GameView>();
  expectTypeOf<Omit<FinishedGameView, 'result'>>().not.toExtend<GameView>();
});

test('une manche terminée montre au plus une carte', () => {
  expectTypeOf<Record<PlayerSlot, Card>>().not.toExtend<SettledRound>();

  expectTypeOf<{ PLAYER_1: Card; PLAYER_2: 'HIDDEN' }>().toExtend<SettledRound>();
  expectTypeOf<{ PLAYER_1: 'HIDDEN'; PLAYER_2: Card }>().toExtend<SettledRound>();
  expectTypeOf<{ PLAYER_1: 'HIDDEN'; PLAYER_2: 'HIDDEN' }>().toExtend<SettledRound>();
});

test("la vue partagée d'un joueur refuse les champs secrets du moteur", () => {
  type WithBoost = Omit<PlayerView, 'hasBoost'> & { hasBoost: boolean };
  // Card[] et non readonly Card[] : le test échoue aussi si `hand` accepte un tableau modifiable.
  type WithHand = Omit<PlayerView, 'hand'> & { hand: Card[] };
  type WithReveal = Omit<PlayerView, 'seesOpponentCard'> & { seesOpponentCard: boolean };

  expectTypeOf<WithBoost>().not.toExtend<PlayerView>();
  expectTypeOf<WithHand>().not.toExtend<PlayerView>();
  expectTypeOf<WithReveal>().not.toExtend<PlayerView>();
});

test("une carte tirée au hasard n'est signalée que dans la vue privée", () => {
  expectTypeOf<PrivateView>().toHaveProperty('isCardRandom').toEqualTypeOf<boolean>();
  expectTypeOf<PlayerView>().not.toHaveProperty('isCardRandom');
  expectTypeOf<PendingGameView>().not.toHaveProperty('isCardRandom');
  expectTypeOf<RevealingGameView>().not.toHaveProperty('isCardRandom');
  expectTypeOf<FinishedGameView>().not.toHaveProperty('isCardRandom');
});

test("une partie annulée n'a ni gagnant ni match nul", () => {
  expectTypeOf<{ winner: 'NONE'; reason: 'BOTH_ABSENT' }>().toExtend<GameResult>();
  expectTypeOf<{ winner: 'NONE'; reason: 'EARLY_LEAVE' }>().toExtend<GameResult>();

  expectTypeOf<{ winner: 'PLAYER_1'; reason: 'BOTH_ABSENT' }>().not.toExtend<GameResult>();
  expectTypeOf<{ winner: 'PLAYER_2'; reason: 'BOTH_ABSENT' }>().not.toExtend<GameResult>();
  expectTypeOf<{ winner: 'DRAW'; reason: 'BOTH_ABSENT' }>().not.toExtend<GameResult>();
  expectTypeOf<{ winner: 'PLAYER_1'; reason: 'EARLY_LEAVE' }>().not.toExtend<GameResult>();
  expectTypeOf<{ winner: 'PLAYER_2'; reason: 'EARLY_LEAVE' }>().not.toExtend<GameResult>();
  expectTypeOf<{ winner: 'DRAW'; reason: 'EARLY_LEAVE' }>().not.toExtend<GameResult>();
});
