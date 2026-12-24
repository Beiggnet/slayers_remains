import {
  type Card,
  CARDS,
  type GameView,
  type PlayerSlot,
  type PlayerView,
} from '@slayers-remains/shared';
import { describe, expect, test } from 'vitest';
import { Match } from './match.js';

// Les vues sont comparées avec toStrictEqual : un champ en trop, même `undefined`, fait échouer.

const ALL_CARDS: Card[] = ['REMOVAL', 'REVEAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'];
const HIDDEN_ROUND = { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' };

/** Chaque scénario est joué deux fois, en échangeant les places. */
const SEATS: { me: PlayerSlot; other: PlayerSlot }[] = [
  { me: 'PLAYER_1', other: 'PLAYER_2' },
  { me: 'PLAYER_2', other: 'PLAYER_1' },
];

function startMatch(): Match {
  const match = new Match();
  match.start();
  return match;
}

/** Pose les deux cartes, `me` en premier, et s'arrête pendant la révélation. */
function reveal(match: Match, me: PlayerSlot, myCard: Card, otherCard: Card): void {
  const other = me === 'PLAYER_1' ? 'PLAYER_2' : 'PLAYER_1';
  const round = match.publicView().rounds.length;
  expect(match.playCard(me, round, myCard)).toBe(true);
  expect(match.playCard(other, round, otherCard)).toBe(true);
}

/** Joue des manches complètes, [carte de `me`, carte adverse]. */
function playRounds(match: Match, me: PlayerSlot, rounds: [Card, Card][]): void {
  for (const [myCard, otherCard] of rounds) {
    reveal(match, me, myCard, otherCard);
    match.endReveal();
  }
}

function player(view: Pick<PlayerView, 'score' | 'hasPlayed' | 'mustPlay'>): PlayerView {
  return { isConnected: true, absenceSecondsLeft: 75, ...view };
}

const choosing = (score: number) => player({ score, hasPlayed: false, mustPlay: true });
const played = (score: number) => player({ score, hasPlayed: true, mustPlay: false });
const idle = (score: number) => player({ score, hasPlayed: false, mustPlay: false });

function allViews(match: Match) {
  return [match.publicView(), match.privateView('PLAYER_1'), match.privateView('PLAYER_2')];
}

/**
 * Cartes nommées dans une vue commune. Les guillemets évitent de trouver REVEAL dans REVEALING, et
 * `result` est retiré car REMOVAL est aussi une raison de fin.
 */
function cardsIn(view: GameView): Card[] {
  const json = JSON.stringify({ ...view, result: undefined });
  return CARDS.filter((card) => json.includes(`"${card}"`));
}

test('la partie attend start() avant de commencer', () => {
  const match = new Match();

  expect(match.publicView()).toStrictEqual({
    phase: 'WAITING',
    secondsLeft: 0,
    players: { PLAYER_1: idle(0), PLAYER_2: idle(0) },
    rounds: [],
  });

  match.start();

  expect(match.publicView()).toStrictEqual({
    phase: 'PLAYING',
    secondsLeft: 0,
    players: { PLAYER_1: choosing(0), PLAYER_2: choosing(0) },
    rounds: [],
  });
});

describe.each(SEATS)('du point de vue de $me', ({ me, other }) => {
  test('une manche passe par la pose, la révélation, puis la manche suivante', () => {
    const match = startMatch();

    match.playCard(me, 0, 'DOUBLE');
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 0,
      players: { [me]: played(0), [other]: choosing(0) },
      rounds: [],
    });

    match.playCard(other, 0, 'REVEAL');
    expect(match.publicView()).toStrictEqual({
      phase: 'REVEALING',
      secondsLeft: 0,
      players: { [me]: played(2), [other]: played(0) },
      rounds: [],
      revealedRound: {
        [me]: { card: 'DOUBLE', finalValue: 4 },
        [other]: { card: 'REVEAL', finalValue: 2 },
      },
    });

    match.endReveal();
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 0,
      players: { [me]: choosing(2), [other]: choosing(0) },
      rounds: [{ [me]: 'DOUBLE', [other]: 'HIDDEN' }],
    });
  });

  test('la vue privée suit la carte posée', () => {
    const match = startMatch();
    const view = { slot: me, opponentCard: null, hasBoost: false };
    const handWithoutDouble = ['REMOVAL', 'REVEAL', 'REVERSE', 'CANCEL', 'BOOST', 'BEATER'];

    expect(match.privateView(me)).toStrictEqual({ ...view, hand: ALL_CARDS, playedCard: null });

    match.playCard(me, 0, 'DOUBLE');
    expect(match.privateView(me)).toStrictEqual({
      ...view,
      hand: handWithoutDouble,
      playedCard: 'DOUBLE',
    });

    match.playCard(other, 0, 'REVEAL');
    const afterReveal = { ...view, hand: handWithoutDouble, playedCard: null };
    expect(match.privateView(me)).toStrictEqual(afterReveal);

    match.endReveal();
    expect(match.privateView(me)).toStrictEqual(afterReveal);
  });

  test('atteindre 4 points termine la partie après la révélation', () => {
    const match = startMatch();
    playRounds(match, me, [
      ['DOUBLE', 'REVEAL'],
      ['CANCEL', 'REVERSE'],
    ]);
    reveal(match, me, 'BEATER', 'DOUBLE');

    // Le score est déjà publié, mais pas encore le résultat.
    expect(match.publicView()).toStrictEqual({
      phase: 'REVEALING',
      secondsLeft: 0,
      players: { [me]: played(4), [other]: played(0) },
      rounds: [
        { [me]: 'DOUBLE', [other]: 'HIDDEN' },
        { [me]: 'CANCEL', [other]: 'HIDDEN' },
      ],
      revealedRound: {
        [me]: { card: 'BEATER', finalValue: 7 },
        [other]: { card: 'DOUBLE', finalValue: 4 },
      },
    });

    match.endReveal();
    expect(match.publicView()).toStrictEqual({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { [me]: idle(4), [other]: idle(0) },
      rounds: [
        { [me]: 'DOUBLE', [other]: 'HIDDEN' },
        { [me]: 'CANCEL', [other]: 'HIDDEN' },
        { [me]: 'BEATER', [other]: 'HIDDEN' },
      ],
      result: { winner: me, reason: 'SCORE' },
    });
  });

  test('REMOVAL face à BEATER termine la partie après la révélation', () => {
    const match = startMatch();
    reveal(match, me, 'REMOVAL', 'BEATER');

    expect(match.publicView()).toStrictEqual({
      phase: 'REVEALING',
      secondsLeft: 0,
      players: { [me]: played(0), [other]: played(0) },
      rounds: [],
      revealedRound: {
        [me]: { card: 'REMOVAL', finalValue: 1 },
        [other]: { card: 'BEATER', finalValue: 7 },
      },
    });

    match.endReveal();
    expect(match.publicView()).toStrictEqual({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { [me]: idle(0), [other]: idle(0) },
      rounds: [{ [me]: 'REMOVAL', [other]: 'HIDDEN' }],
      result: { winner: me, reason: 'REMOVAL' },
    });
  });

  test('sans carte restante, le plus haut score gagne', () => {
    const match = startMatch();
    playRounds(match, me, [
      ['REMOVAL', 'REMOVAL'],
      ['REVEAL', 'REVEAL'],
      ['REVERSE', 'REVERSE'],
      ['BEATER', 'BEATER'],
      ['CANCEL', 'DOUBLE'],
      ['BOOST', 'CANCEL'],
      ['DOUBLE', 'BOOST'],
    ]);

    expect(match.publicView()).toStrictEqual({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { [me]: idle(2), [other]: idle(1) },
      rounds: [
        HIDDEN_ROUND,
        HIDDEN_ROUND,
        HIDDEN_ROUND,
        HIDDEN_ROUND,
        { [me]: 'CANCEL', [other]: 'HIDDEN' },
        { [me]: 'BOOST', [other]: 'HIDDEN' },
        { [me]: 'HIDDEN', [other]: 'BOOST' },
      ],
      result: { winner: me, reason: 'NO_CARDS_LEFT' },
    });
    expect(match.privateView(me).hand).toEqual([]);
  });

  test('le +2 est montré à son seul propriétaire, pendant son choix seulement', () => {
    const match = startMatch();
    const boosts = () => [match.privateView(me).hasBoost, match.privateView(other).hasBoost];

    reveal(match, me, 'BOOST', 'REVEAL');
    expect(boosts()).toEqual([false, false]);

    match.endReveal();
    expect(boosts()).toEqual([true, false]);
    // La vue commune complète : rien n'y signale le bonus à l'adversaire.
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 0,
      players: { [me]: choosing(1), [other]: choosing(0) },
      rounds: [{ [me]: 'BOOST', [other]: 'HIDDEN' }],
    });

    match.playCard(other, 1, 'CANCEL');
    expect(boosts()).toEqual([true, false]);

    // BOOST n'est plus dans la main : une pose refusée ne retire pas le bonus.
    match.playCard(me, 1, 'BOOST');
    expect(boosts()).toEqual([true, false]);
  });

  test('le +2 disparaît dès la pose et sa valeur ne reste pas après la révélation', () => {
    const match = startMatch();
    playRounds(match, me, [['BOOST', 'REVEAL']]);

    match.playCard(me, 1, 'DOUBLE');
    expect(match.privateView(me).hasBoost).toBe(false);
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 0,
      players: { [me]: played(1), [other]: choosing(0) },
      rounds: [{ [me]: 'BOOST', [other]: 'HIDDEN' }],
    });

    match.playCard(other, 1, 'CANCEL');
    expect(match.publicView().revealedRound).toStrictEqual({
      [me]: { card: 'DOUBLE', finalValue: 6 },
      [other]: { card: 'CANCEL', finalValue: 5 },
    });

    match.endReveal();
    expect(match.privateView(me).hasBoost).toBe(false);
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 0,
      players: { [me]: choosing(2), [other]: choosing(0) },
      rounds: [
        { [me]: 'BOOST', [other]: 'HIDDEN' },
        { [me]: 'DOUBLE', [other]: 'HIDDEN' },
      ],
    });
  });

  test("sans REVEAL, la carte posée par l'adversaire ne change rien à la vue privée", () => {
    const match = startMatch();
    const expected = {
      slot: me,
      hand: ALL_CARDS,
      playedCard: null,
      opponentCard: null,
      hasBoost: false,
    };
    expect(match.privateView(me)).toStrictEqual(expected);

    expect(match.playCard(other, 0, 'DOUBLE')).toBe(true);
    expect(match.privateView(me)).toStrictEqual(expected);
  });

  test("la vue privée ne contient rien de l'adversaire, même après un REVEAL", () => {
    const match = startMatch();
    playRounds(match, me, [['REVEAL', 'BOOST']]);
    const expected = {
      slot: me,
      hand: ['REMOVAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'],
      playedCard: null,
      opponentCard: null,
      hasBoost: false,
    };
    expect(match.privateView(me)).toStrictEqual(expected);

    match.playCard(other, 1, 'CANCEL');
    expect(match.privateView(me)).toStrictEqual(expected);
  });
});

test('sans carte restante et à égalité de score, la partie est nulle', () => {
  const match = startMatch();
  playRounds(match, 'PLAYER_1', [
    ['REMOVAL', 'REMOVAL'],
    ['REVEAL', 'REVEAL'],
    ['REVERSE', 'REVERSE'],
    ['BEATER', 'BEATER'],
    ['CANCEL', 'DOUBLE'],
    ['DOUBLE', 'CANCEL'],
    ['BOOST', 'BOOST'],
  ]);

  expect(match.publicView()).toStrictEqual({
    phase: 'FINISHED',
    secondsLeft: 0,
    players: { PLAYER_1: idle(1), PLAYER_2: idle(1) },
    rounds: [
      HIDDEN_ROUND,
      HIDDEN_ROUND,
      HIDDEN_ROUND,
      HIDDEN_ROUND,
      { PLAYER_1: 'CANCEL', PLAYER_2: 'HIDDEN' },
      { PLAYER_1: 'HIDDEN', PLAYER_2: 'CANCEL' },
      HIDDEN_ROUND,
    ],
    result: { winner: 'DRAW', reason: 'NO_CARDS_LEFT' },
  });

  // Les deux ont fini par BOOST : sans manche suivante, personne ne voit de bonus.
  expect(match.privateView('PLAYER_1').hasBoost).toBe(false);
  expect(match.privateView('PLAYER_2').hasBoost).toBe(false);
});

test('à égalité, les deux cartes sont montrées puis cachées', () => {
  const match = startMatch();
  reveal(match, 'PLAYER_1', 'BEATER', 'BEATER');
  expect(match.publicView().revealedRound).toStrictEqual({
    PLAYER_1: { card: 'BEATER', finalValue: 7 },
    PLAYER_2: { card: 'BEATER', finalValue: 7 },
  });

  match.endReveal();
  expect(match.publicView().rounds).toStrictEqual([HIDDEN_ROUND]);
});

test('la vue commune ne nomme que les cartes visibles, à chaque moment de la partie', () => {
  const match = startMatch();
  const seen = () => cardsIn(match.publicView());
  expect(seen()).toEqual([]);

  // Une égalité : les deux cartes sont recachées.
  match.playCard('PLAYER_1', 0, 'REVEAL');
  expect(seen()).toEqual([]);
  match.playCard('PLAYER_2', 0, 'REVEAL');
  expect(seen()).toEqual(['REVEAL']);
  match.endReveal();
  expect(seen()).toEqual([]);

  // DOUBLE perd et est recachée, la carte gagnante reste visible.
  match.playCard('PLAYER_2', 1, 'DOUBLE');
  expect(seen()).toEqual([]);
  match.playCard('PLAYER_1', 1, 'CANCEL');
  expect(seen()).toEqual(['DOUBLE', 'CANCEL']);
  match.endReveal();
  expect(seen()).toEqual(['CANCEL']);

  // La dernière carte perdante est aussi recachée quand la partie se termine.
  match.playCard('PLAYER_1', 2, 'BEATER');
  expect(seen()).toEqual(['CANCEL']);
  match.playCard('PLAYER_2', 2, 'REMOVAL');
  expect(seen()).toEqual(['REMOVAL', 'CANCEL', 'BEATER']);
  match.endReveal();
  expect(match.publicView().phase).toBe('FINISHED');
  expect(seen()).toEqual(['REMOVAL', 'CANCEL']);
});

describe('actions refusées, sans aucun changement des vues', () => {
  const waiting = () => new Match();
  const oneCardPlayed = () => {
    const match = startMatch();
    match.playCard('PLAYER_1', 0, 'DOUBLE');
    return match;
  };
  const revealing = () => {
    const match = oneCardPlayed();
    match.playCard('PLAYER_2', 0, 'REVEAL');
    return match;
  };
  const secondRound = () => {
    const match = revealing();
    match.endReveal();
    return match;
  };
  /** PLAYER_1 a déjà joué DOUBLE, PLAYER_2 vient de poser le sien face cachée. */
  const sameCardHidden = () => {
    const match = secondRound();
    match.playCard('PLAYER_2', 1, 'DOUBLE');
    return match;
  };
  const finished = () => {
    const match = startMatch();
    playRounds(match, 'PLAYER_1', [['REMOVAL', 'BEATER']]);
    return match;
  };

  test.each<[string, () => Match, PlayerSlot, number, string]>([
    ['avant le début', waiting, 'PLAYER_1', 0, 'BOOST'],
    ['pendant la révélation, manche révélée', revealing, 'PLAYER_1', 0, 'BOOST'],
    ['pendant la révélation, manche suivante', revealing, 'PLAYER_1', 1, 'BOOST'],
    ['après la fin', finished, 'PLAYER_1', 1, 'BOOST'],
    ['manche déjà passée', secondRound, 'PLAYER_1', 0, 'BOOST'],
    ['manche future', secondRound, 'PLAYER_1', 2, 'BOOST'],
    ['double pose avec une autre carte', oneCardPlayed, 'PLAYER_1', 0, 'BOOST'],
    ['double pose de la même carte', oneCardPlayed, 'PLAYER_1', 0, 'DOUBLE'],
    ['carte gagnante déjà jouée', secondRound, 'PLAYER_1', 1, 'DOUBLE'],
    ['carte perdante déjà jouée', secondRound, 'PLAYER_2', 1, 'REVEAL'],
    [
      "carte déjà jouée, posée face cachée par l'adversaire",
      sameCardHidden,
      'PLAYER_1',
      1,
      'DOUBLE',
    ],
    ['carte inconnue', secondRound, 'PLAYER_1', 1, 'HIDDEN'],
  ])('carte refusée : %s', (_case, createMatch, slot, round, card) => {
    const match = createMatch();
    const before = allViews(match);

    // Un client modifié peut envoyer un nom qui n'est pas une carte.
    expect(match.playCard(slot, round, card as Card)).toBe(false);
    expect(allViews(match)).toStrictEqual(before);
  });

  test('après une double pose refusée, la première carte est bien celle jouée', () => {
    const match = oneCardPlayed();
    match.playCard('PLAYER_1', 0, 'BEATER');
    match.playCard('PLAYER_2', 0, 'REVEAL');

    expect(match.publicView().revealedRound?.PLAYER_1.card).toBe('DOUBLE');
  });

  test.each([
    ['avant le début', waiting],
    ['pendant la pose', oneCardPlayed],
    ['après la fin', finished],
  ])('endReveal() sans effet : %s', (_case, createMatch) => {
    const match = createMatch();
    const before = allViews(match);

    match.endReveal();
    expect(allViews(match)).toStrictEqual(before);
  });

  test.each([
    ['pendant la pose', oneCardPlayed],
    ['pendant la révélation', revealing],
    ['après la fin', finished],
  ])('start() sans effet : %s', (_case, createMatch) => {
    const match = createMatch();
    const before = allViews(match);

    match.start();
    expect(allViews(match)).toStrictEqual(before);
  });
});

test('modifier une vue reçue ne change pas la partie', () => {
  const match = startMatch();
  playRounds(match, 'PLAYER_1', [['DOUBLE', 'REVEAL']]);
  const before = structuredClone(allViews(match));

  const view = match.publicView();
  view.players.PLAYER_1.score = 99;
  view.rounds[0] = { PLAYER_1: 'HIDDEN', PLAYER_2: 'BEATER' };
  view.rounds.push({ PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' });
  match.privateView('PLAYER_1').hand.length = 0;
  expect(allViews(match)).toStrictEqual(before);

  reveal(match, 'PLAYER_1', 'REMOVAL', 'BEATER');
  const revealed = match.publicView();
  if (revealed.phase === 'REVEALING') revealed.revealedRound.PLAYER_1.finalValue = 99;
  expect(match.publicView().revealedRound?.PLAYER_1.finalValue).toBe(1);

  match.endReveal();
  const finished = match.publicView();
  if (finished.phase === 'FINISHED') finished.result.winner = 'PLAYER_2';
  expect(match.publicView().result?.winner).toBe('PLAYER_1');
});
