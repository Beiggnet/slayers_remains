import {
  type Card,
  CARDS,
  type GameView,
  type PlayerSlot,
  type PlayerView,
  type RevealedCard,
  type RevealedRound,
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

type RandomInt = (max: number) => number;
/** Les deux extrémités du tirage : première et dernière carte de la main. */
const pickFirst: RandomInt = () => 0;
const pickLast: RandomInt = (max) => max - 1;

function startMatch(randomInt: RandomInt = pickFirst): Match {
  const match = new Match(randomInt);
  match.start();
  return match;
}

function opponentOf(slot: PlayerSlot): PlayerSlot {
  return slot === 'PLAYER_1' ? 'PLAYER_2' : 'PLAYER_1';
}

/** Pose les deux cartes, `me` en premier, et s'arrête pendant la révélation. */
function reveal(match: Match, me: PlayerSlot, myCard: Card, otherCard: Card): void {
  const other = opponentOf(me);
  const round = match.publicView().rounds.length;
  expect(match.playCard(me, round, myCard)).toBe(true);
  expect(match.playCard(other, round, otherCard)).toBe(true);
}

/** Laisse passer les 4 secondes de révélation. */
function endReveal(match: Match): void {
  expect(match.publicView().phase).toBe('REVEALING');
  match.advance(4_000);
}

/** Joue des manches complètes, [carte de `me`, carte adverse]. */
function playRounds(match: Match, me: PlayerSlot, rounds: [Card, Card][]): void {
  for (const [myCard, otherCard] of rounds) {
    reveal(match, me, myCard, otherCard);
    endReveal(match);
  }
}

function player(view: Pick<PlayerView, 'score' | 'hasPlayed' | 'mustPlay'>): PlayerView {
  return { nickname: '', theme: 0, isConnected: true, absenceSecondsLeft: 75, ...view };
}

const choosing = (score: number) => player({ score, hasPlayed: false, mustPlay: true });
const played = (score: number) => player({ score, hasPlayed: true, mustPlay: false });
const idle = (score: number) => player({ score, hasPlayed: false, mustPlay: false });

const shown = (card: Card, finalValue: number): RevealedCard => ({
  card,
  finalValue,
  isPowerCancelled: false,
});
const cancelled = (card: Card, finalValue: number): RevealedCard => ({
  card,
  finalValue,
  isPowerCancelled: true,
});

function allViews(match: Match) {
  return [match.publicView(), match.privateView('PLAYER_1'), match.privateView('PLAYER_2')];
}

/** Toutes les vues, sauf le minuteur, qui avance pendant la pose. */
function viewsWithoutTimer(match: Match) {
  const [publicView, ...privateViews] = allViews(match);
  return [{ ...publicView, secondsLeft: null }, ...privateViews];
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
  const match = new Match(pickFirst);

  expect(match.publicView()).toStrictEqual({
    phase: 'WAITING',
    secondsLeft: 0,
    players: { PLAYER_1: idle(0), PLAYER_2: idle(0) },
    rounds: [],
  });

  match.start();

  expect(match.publicView()).toStrictEqual({
    phase: 'PLAYING',
    secondsLeft: 45,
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
      secondsLeft: 45,
      players: { [me]: played(0), [other]: choosing(0) },
      rounds: [],
    });

    match.playCard(other, 0, 'REVEAL');
    expect(match.publicView()).toStrictEqual({
      phase: 'REVEALING',
      secondsLeft: 4,
      players: { [me]: played(2), [other]: played(0) },
      rounds: [],
      revealedRound: {
        [me]: shown('DOUBLE', 4),
        [other]: shown('REVEAL', 2),
        winner: me,
        reason: 'HIGHEST_VALUE',
        points: 2,
      },
    });

    endReveal(match);
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      // REVEAL impose l'ordre : `me` pose en premier.
      players: { [me]: choosing(2), [other]: idle(0) },
      rounds: [{ [me]: 'DOUBLE', [other]: 'HIDDEN' }],
    });
  });

  test('la carte posée quitte la main, sans être nommée dans la vue privée', () => {
    const match = startMatch();
    const view = { slot: me, opponentCard: null, hasBoost: false, isCardRandom: false };
    const handWithoutDouble = ['REMOVAL', 'REVEAL', 'REVERSE', 'CANCEL', 'BOOST', 'BEATER'];

    expect(match.privateView(me)).toStrictEqual({ ...view, hand: ALL_CARDS, playedCard: null });

    const afterPlay = { ...view, hand: handWithoutDouble, playedCard: null };
    match.playCard(me, 0, 'DOUBLE');
    expect(match.privateView(me)).toStrictEqual(afterPlay);

    match.playCard(other, 0, 'REVEAL');
    expect(match.privateView(me)).toStrictEqual(afterPlay);

    endReveal(match);
    expect(match.privateView(me)).toStrictEqual(afterPlay);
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
      secondsLeft: 4,
      players: { [me]: played(4), [other]: played(0) },
      rounds: [
        { [me]: 'DOUBLE', [other]: 'HIDDEN' },
        { [me]: 'CANCEL', [other]: 'HIDDEN' },
      ],
      revealedRound: {
        [me]: shown('BEATER', 7),
        [other]: shown('DOUBLE', 4),
        winner: me,
        reason: 'HIGHEST_VALUE',
        points: 1,
      },
    });

    endReveal(match);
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
      secondsLeft: 4,
      players: { [me]: played(0), [other]: played(0) },
      rounds: [],
      revealedRound: {
        [me]: shown('REMOVAL', 1),
        [other]: shown('BEATER', 7),
        winner: me,
        reason: 'REMOVAL',
        points: 0,
      },
    });

    endReveal(match);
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

    reveal(match, me, 'BOOST', 'REMOVAL');
    expect(boosts()).toEqual([false, false]);

    endReveal(match);
    expect(boosts()).toEqual([true, false]);
    // La vue commune complète : rien n'y signale le bonus à l'adversaire.
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { [me]: choosing(1), [other]: choosing(0) },
      rounds: [{ [me]: 'BOOST', [other]: 'HIDDEN' }],
    });

    expect(match.playCard(other, 1, 'CANCEL')).toBe(true);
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
      secondsLeft: 45,
      players: { [me]: played(1), [other]: choosing(0) },
      rounds: [{ [me]: 'BOOST', [other]: 'HIDDEN' }],
    });

    match.playCard(other, 1, 'CANCEL');
    expect(match.publicView().revealedRound).toStrictEqual({
      [me]: cancelled('DOUBLE', 6),
      [other]: shown('CANCEL', 5),
      winner: me,
      reason: 'HIGHEST_VALUE',
      points: 1,
    });

    endReveal(match);
    expect(match.privateView(me).hasBoost).toBe(false);
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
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
      isCardRandom: false,
    };
    expect(match.privateView(me)).toStrictEqual(expected);

    expect(match.playCard(other, 0, 'DOUBLE')).toBe(true);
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
    PLAYER_1: shown('BEATER', 7),
    PLAYER_2: shown('BEATER', 7),
    winner: 'DRAW',
    reason: 'TIE',
    points: 0,
  });

  endReveal(match);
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
  endReveal(match);
  expect(seen()).toEqual([]);

  // DOUBLE perd et est recachée, la carte gagnante reste visible.
  match.playCard('PLAYER_2', 1, 'DOUBLE');
  expect(seen()).toEqual([]);
  match.playCard('PLAYER_1', 1, 'CANCEL');
  expect(seen()).toEqual(['DOUBLE', 'CANCEL']);
  endReveal(match);
  expect(seen()).toEqual(['CANCEL']);

  // La dernière carte perdante est aussi recachée quand la partie se termine.
  match.playCard('PLAYER_1', 2, 'BEATER');
  expect(seen()).toEqual(['CANCEL']);
  match.playCard('PLAYER_2', 2, 'REMOVAL');
  expect(seen()).toEqual(['REMOVAL', 'CANCEL', 'BEATER']);
  endReveal(match);
  expect(match.publicView().phase).toBe('FINISHED');
  expect(seen()).toEqual(['REMOVAL', 'CANCEL']);
});

describe('actions refusées, sans aucun changement des vues', () => {
  const waiting = () => new Match(pickFirst);
  const oneCardPlayed = () => {
    const match = startMatch();
    match.playCard('PLAYER_1', 0, 'DOUBLE');
    return match;
  };
  const revealing = () => {
    const match = oneCardPlayed();
    expect(match.playCard('PLAYER_2', 0, 'REMOVAL')).toBe(true);
    return match;
  };
  const secondRound = () => {
    const match = revealing();
    endReveal(match);
    return match;
  };
  /** PLAYER_1 a déjà joué DOUBLE, PLAYER_2 vient de poser le sien face cachée. */
  const sameCardHidden = () => {
    const match = secondRound();
    expect(match.playCard('PLAYER_2', 1, 'DOUBLE')).toBe(true);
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
    ['carte perdante déjà jouée', secondRound, 'PLAYER_2', 1, 'REMOVAL'],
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
  ])('4 secondes ne terminent que la révélation : %s', (_case, createMatch) => {
    const match = createMatch();
    const before = viewsWithoutTimer(match);

    match.advance(4_000);
    expect(viewsWithoutTimer(match)).toStrictEqual(before);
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

test('chaque pseudo est public, à sa place, du début à la fin', () => {
  const match = new Match(pickFirst);
  const nicknames = () => {
    const { PLAYER_1, PLAYER_2 } = match.publicView().players;
    return [PLAYER_1.nickname, PLAYER_2.nickname];
  };
  expect(nicknames()).toEqual(['', '']);

  match.setNickname('PLAYER_2', 'Maëlle');
  expect(nicknames()).toEqual(['', 'Maëlle']);
  match.setNickname('PLAYER_2', '');
  match.setNickname('PLAYER_1', 'Léo');
  expect(nicknames()).toEqual(['Léo', '']);

  match.setNickname('PLAYER_2', 'Zoé');
  match.start();
  expect(nicknames()).toEqual(['Léo', 'Zoé']);
  reveal(match, 'PLAYER_1', 'REMOVAL', 'BEATER');
  expect(nicknames()).toEqual(['Léo', 'Zoé']);
  endReveal(match);
  expect(match.publicView().phase).toBe('FINISHED');
  expect(nicknames()).toEqual(['Léo', 'Zoé']);
  // La vue privée ne change pas.
  expect(JSON.stringify(match.privateView('PLAYER_1'))).not.toMatch(/Léo|Zoé/);
});

test("l'univers de chaque joueur est public, à sa place, du début à la fin", () => {
  const match = new Match(pickFirst);
  const themes = () => {
    const { PLAYER_1, PLAYER_2 } = match.publicView().players;
    return [PLAYER_1.theme, PLAYER_2.theme];
  };
  expect(themes()).toEqual([0, 0]);

  match.setTheme('PLAYER_2', 3);
  expect(themes()).toEqual([0, 3]);
  match.setTheme('PLAYER_2', 0);
  match.setTheme('PLAYER_1', 1);
  expect(themes()).toEqual([1, 0]);

  match.setTheme('PLAYER_2', 2);
  match.start();
  expect(themes()).toEqual([1, 2]);
  reveal(match, 'PLAYER_1', 'REMOVAL', 'BEATER');
  expect(themes()).toEqual([1, 2]);
  endReveal(match);
  expect(match.publicView().phase).toBe('FINISHED');
  expect(themes()).toEqual([1, 2]);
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

  endReveal(match);
  const finished = match.publicView();
  if (finished.phase === 'FINISHED') finished.result.winner = 'PLAYER_2';
  expect(match.publicView().result?.winner).toBe('PLAYER_1');
});

describe.each(SEATS)('résultat de la révélation du point de vue de $me', ({ me, other }) => {
  test.each<{
    name: string;
    before?: [Card, Card][];
    cards: [Card, Card];
    expected: [RevealedCard, RevealedCard];
    winner: PlayerSlot | 'DRAW';
    reason: RevealedRound['reason'];
    points: number;
  }>([
    {
      name: 'manche inversée',
      cards: ['REVEAL', 'REVERSE'],
      expected: [shown('REVEAL', 2), shown('REVERSE', 3)],
      winner: me,
      reason: 'LOWEST_VALUE',
      points: 1,
    },
    {
      name: 'inversion annulée',
      cards: ['REVERSE', 'CANCEL'],
      expected: [cancelled('REVERSE', 3), shown('CANCEL', 5)],
      winner: other,
      reason: 'HIGHEST_VALUE',
      points: 1,
    },
    {
      name: 'deux CANCEL',
      cards: ['CANCEL', 'CANCEL'],
      expected: [cancelled('CANCEL', 5), cancelled('CANCEL', 5)],
      winner: 'DRAW',
      reason: 'TIE',
      points: 0,
    },
    {
      name: 'le +2 crée une égalité',
      before: [['BOOST', 'REMOVAL']],
      cards: ['CANCEL', 'BEATER'],
      expected: [shown('CANCEL', 7), shown('BEATER', 7)],
      winner: 'DRAW',
      reason: 'TIE',
      points: 0,
    },
    {
      name: 'REMOVAL bat BEATER malgré son +2',
      before: [['REVERSE', 'BOOST']],
      cards: ['REMOVAL', 'BEATER'],
      expected: [shown('REMOVAL', 1), shown('BEATER', 9)],
      winner: me,
      reason: 'REMOVAL',
      points: 0,
    },
  ])('$name', ({ before = [], cards, expected, winner, reason, points }) => {
    const match = startMatch();
    playRounds(match, me, before);
    expect(match.publicView()).not.toHaveProperty('revealedRound');
    reveal(match, me, ...cards);
    expect(match.publicView().revealedRound).toStrictEqual({
      [me]: expected[0],
      [other]: expected[1],
      winner,
      reason,
      points,
    });
    endReveal(match);
    expect(match.publicView()).not.toHaveProperty('revealedRound');
  });
});

describe.each(SEATS)('carte posée par $me : de dos, sauf si $other la voit', ({ me, other }) => {
  /** Manche 1 jouée, puis DOUBLE posée par `me`. */
  const playDoubleAfter = (myCard: Card, otherCard: Card) => {
    const match = startMatch();
    playRounds(match, me, [[myCard, otherCard]]);
    expect(match.playCard(me, 1, 'DOUBLE')).toBe(true);
    return match;
  };
  const cardSeen = (match: Match) => [
    match.privateView(me).playedCard,
    match.privateView(other).opponentCard,
  ];

  test.each<[string, Card, Card]>([
    ['manche ordinaire', 'CANCEL', 'BOOST'],
    ['deux REVEAL', 'REVEAL', 'REVEAL'],
    ['REVEAL adverse annulé', 'CANCEL', 'REVEAL'],
  ])('de dos : %s', (_case, myCard, otherCard) => {
    const match = playDoubleAfter(myCard, otherCard);
    expect(match.publicView().players[me].hasPlayed).toBe(true);
    expect(cardSeen(match)).toEqual([null, null]);
    expect(match.privateView(me).hand).not.toContain('DOUBLE');
  });

  test('le REVEAL de `me` ne montre pas sa propre carte', () => {
    const match = startMatch();
    playRounds(match, me, [['REVEAL', 'BOOST']]);
    match.playCard(other, 1, 'CANCEL');
    expect(cardSeen(match)).toEqual([null, null]);
    expect(match.privateView(other).playedCard).toBe('CANCEL');
  });

  test('visible des deux côtés avec un +2, sans le signaler', () => {
    const match = startMatch();
    playRounds(match, me, [['BOOST', 'REVEAL']]);
    // Rien n'est montré avant la pose.
    expect(cardSeen(match)).toEqual([null, null]);
    expect(match.privateView(me).hasBoost).toBe(true);

    match.playCard(me, 1, 'DOUBLE');
    expect(match.privateView(me)).toStrictEqual({
      slot: me,
      hand: ['REMOVAL', 'REVEAL', 'REVERSE', 'CANCEL', 'BEATER'],
      playedCard: 'DOUBLE',
      opponentCard: null,
      hasBoost: false,
      isCardRandom: false,
    });
    expect(match.privateView(other)).toStrictEqual({
      slot: other,
      hand: ['REMOVAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'],
      playedCard: null,
      opponentCard: 'DOUBLE',
      hasBoost: false,
      isCardRandom: false,
    });

    // Ni pendant la révélation, ni à la manche suivante.
    match.playCard(other, 1, 'CANCEL');
    expect(match.publicView().phase).toBe('REVEALING');
    expect(cardSeen(match)).toEqual([null, null]);
    endReveal(match);
    expect(cardSeen(match)).toEqual([null, null]);
    match.playCard(me, 2, 'BEATER');
    expect(cardSeen(match)).toEqual([null, null]);
  });

  test('visible aussi quand elle est tirée au hasard', () => {
    const match = startMatch(pickLast);
    playRounds(match, me, [['BOOST', 'REVEAL']]);
    match.advance(45_000);
    expect(cardSeen(match)).toEqual(['BEATER', 'BEATER']);
    expect(match.privateView(me).hand).not.toContain('BEATER');
  });

  test("visible même si l'adversaire est coupé, puis plus du tout après la fin", () => {
    const match = startMatch();
    playRounds(match, me, [['BOOST', 'REVEAL']]);
    match.setConnected(other, false);
    match.playCard(me, 1, 'DOUBLE');
    expect(cardSeen(match)).toEqual(['DOUBLE', 'DOUBLE']);

    match.advance(75_000);
    expect(match.publicView().phase).toBe('FINISHED');
    expect(cardSeen(match)).toEqual([null, null]);
  });
});

test('à chaque étape, chacun voit de sa carte ce que son adversaire en voit', () => {
  const seen = { hidden: 0, shown: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    // Suite fixe pour chaque partie : un échec se reproduit.
    let value = seed;
    const pick = (max: number) => {
      value = (value * 48_271) % 2_147_483_647;
      return value % max;
    };
    const match = startMatch(pick);
    while (match.publicView().phase !== 'FINISHED') {
      const { players, rounds } = match.publicView();
      const slot = SEATS.map(({ me }) => me).find((me) => players[me].mustPlay);
      if (slot === undefined) {
        endReveal(match);
      } else {
        const { hand } = match.privateView(slot);
        match.playCard(slot, rounds.length, hand[pick(hand.length)] as Card);
      }

      for (const { me, other } of SEATS) {
        const { playedCard } = match.privateView(me);
        expect(playedCard).toBe(match.privateView(other).opponentCard);
        if (match.publicView().phase === 'PLAYING' && match.publicView().players[me].hasPlayed) {
          seen[playedCard === null ? 'hidden' : 'shown']++;
        }
      }
    }
  }
  // Les deux cas ont bien été rencontrés.
  expect(seen.hidden).toBeGreaterThan(0);
  expect(seen.shown).toBeGreaterThan(0);
});

describe.each(SEATS)('départ de $me au début de la partie', ({ me, other }) => {
  const cancelledGame = { winner: 'NONE', reason: 'EARLY_LEAVE' };
  const forfeit = { winner: other, reason: 'FORFEIT' };
  const cases = [
    { ms: 0, result: cancelledGame },
    { ms: 2_999, result: cancelledGame },
    { ms: 3_000, result: forfeit },
    { ms: 3_001, result: forfeit },
  ];

  test.each(cases)('après $ms ms : $result.reason', ({ ms, result }) => {
    const match = startMatch();
    match.advance(ms);
    match.leave(me);
    expect(match.publicView()).toStrictEqual({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { PLAYER_1: idle(0), PLAYER_2: idle(0) },
      rounds: [],
      result,
    });
  });

  test.each(cases)('adversaire coupé depuis $ms ms : $result.reason', ({ ms, result }) => {
    const match = startMatch();
    match.setConnected(other, false);
    // Le délai avance pendant l'absence, contrairement au minuteur.
    match.advance(ms);
    expect(match.publicView().secondsLeft).toBe(45);
    match.leave(me);
    expect(match.publicView().result).toStrictEqual(result);
  });

  test.each(cases)('carte posée, départ à $ms ms : $result.reason', ({ ms, result }) => {
    for (const author of [me, other]) {
      const match = startMatch();
      match.playCard(author, 0, 'DOUBLE');
      match.advance(ms);
      match.leave(me);
      expect(match.publicView().result).toStrictEqual(result);
      expect(cardsIn(match.publicView())).toEqual([]);
      expect(match.privateView(opponentOf(author)).opponentCard).toBeNull();
    }
  });

  test('la révélation compte dans les 3 secondes', () => {
    const match = startMatch();
    match.advance(1_000);
    reveal(match, me, 'DOUBLE', 'REMOVAL');
    match.advance(1_999);
    match.leave(me);
    expect(match.publicView().result).toStrictEqual(cancelledGame);
  });

  test("l'attente avant le début ne compte pas", () => {
    const match = new Match(pickFirst);
    match.advance(100_000);
    match.start();
    match.advance(2_999);
    match.leave(me);
    expect(match.publicView().result).toStrictEqual(cancelledGame);
  });
});

describe('minuteur', () => {
  test('la manche se termine à 45 secondes pile', () => {
    const match = startMatch();
    match.advance(1);
    expect(match.publicView().secondsLeft).toBe(45);
    match.advance(999);
    expect(match.publicView().secondsLeft).toBe(44);

    match.advance(43_999);
    expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 1 });
    match.advance(1);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 4 });
  });

  test('la révélation se termine à 4 secondes pile', () => {
    const match = startMatch();
    reveal(match, 'PLAYER_1', 'DOUBLE', 'REMOVAL');

    match.advance(3_999);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 1 });
    match.advance(1);
    expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 45 });
  });

  test('le temps en trop est reporté sur la suite', () => {
    const match = startMatch();
    match.advance(45_000 + 4_000 + 1_000);
    expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 44 });
    expect(match.publicView().rounds).toHaveLength(1);
  });

  test('une pose ne relance pas les 45 secondes communes', () => {
    const match = startMatch();
    match.advance(10_000);
    match.playCard('PLAYER_1', 0, 'DOUBLE');
    expect(match.publicView().secondsLeft).toBe(35);
  });

  test.each([
    ['première', pickFirst, 'REMOVAL', 'REVEAL'],
    ['dernière', pickLast, 'BEATER', 'BOOST'],
  ])('la %s carte de la main peut être tirée', (_case, randomInt, bothCard, nextCard) => {
    const match = startMatch(randomInt);
    match.advance(45_000);
    expect(match.publicView().revealedRound).toMatchObject({
      PLAYER_1: { card: bothCard },
      PLAYER_2: { card: bothCard },
    });

    // La carte jouée a quitté la main : elle ne peut pas être tirée à nouveau.
    match.advance(4_000 + 45_000);
    expect(match.publicView().revealedRound).toMatchObject({
      PLAYER_1: { card: nextCard },
      PLAYER_2: { card: nextCard },
    });
  });

  test('un coup arrivé à la fin du temps est refusé, puis ignoré à la manche suivante', () => {
    const match = startMatch();
    match.advance(45_000);
    expect(match.playCard('PLAYER_1', 0, 'BEATER')).toBe(false);
    expect(match.publicView().revealedRound?.PLAYER_1.card).toBe('REMOVAL');

    match.advance(4_000);
    const before = allViews(match);
    expect(match.playCard('PLAYER_1', 0, 'BEATER')).toBe(false);
    expect(allViews(match)).toStrictEqual(before);
  });

  test('un coup posé juste avant la fin du temps est gardé', () => {
    const match = startMatch();
    match.advance(44_999);
    expect(match.playCard('PLAYER_1', 0, 'BEATER')).toBe(true);
    match.advance(1);
    expect(match.publicView().revealedRound?.PLAYER_1.card).toBe('BEATER');
  });

  test('un tirage hors de la main est signalé, sans nommer de carte', () => {
    const match = startMatch((max) => max);
    expect(() => match.advance(45_000)).toThrow('Le tirage au hasard est sorti de la main.');
  });
});

describe.each(SEATS)('hasard, REVEAL et +2 du point de vue de $me', ({ me, other }) => {
  /** `me` a joué REVEAL et `other` BOOST : `other` pose donc en premier, avec un +2. */
  const afterReveal = (randomInt?: RandomInt) => {
    const match = startMatch(randomInt);
    playRounds(match, me, [['REVEAL', 'BOOST']]);
    return match;
  };
  const handAfterReveal = ['REMOVAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'];
  const waitingView = {
    slot: me,
    hand: handAfterReveal,
    playedCard: null,
    opponentCard: null,
    hasBoost: false,
    isCardRandom: false,
  };

  test('seul le joueur en retard reçoit une carte au hasard, tirée de sa main', () => {
    const maxValues: number[] = [];
    const match = startMatch((max) => {
      maxValues.push(max);
      return 0;
    });
    playRounds(match, me, [['REMOVAL', 'DOUBLE']]);

    // La première carte de `other` est REMOVAL, déjà jouée par `me`.
    match.playCard(me, 1, 'CANCEL');
    match.advance(45_000);
    expect(match.publicView().revealedRound).toMatchObject({
      [me]: { card: 'CANCEL' },
      [other]: { card: 'REMOVAL' },
    });
    expect(maxValues).toEqual([6]);
  });

  test("sans REVEAL, la carte tirée pour l'adversaire n'apparaît qu'à la révélation", () => {
    const match = startMatch(pickLast);
    match.playCard(me, 0, 'DOUBLE');
    const before = match.privateView(me);
    match.advance(44_999);
    expect(match.privateView(me)).toStrictEqual(before);
    expect(cardsIn(match.publicView())).toEqual([]);

    match.advance(1);
    expect(match.publicView().revealedRound?.[other].card).toBe('BEATER');
    expect(match.privateView(me)).toStrictEqual({ ...before, playedCard: null });
  });

  test("la révélation où REVEAL vient d'être joué ne montre pas encore de carte adverse", () => {
    const match = startMatch();
    reveal(match, me, 'REVEAL', 'BOOST');
    expect(match.publicView().phase).toBe('REVEALING');
    expect(match.privateView(me).opponentCard).toBeNull();
    expect(match.privateView(other).opponentCard).toBeNull();
  });

  test("après un REVEAL, l'adversaire pose en premier", () => {
    const match = afterReveal();
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { [me]: idle(0), [other]: choosing(1) },
      rounds: [{ [me]: 'HIDDEN', [other]: 'BOOST' }],
    });
    expect(match.privateView(me)).toStrictEqual(waitingView);
    // Celui qui pose en premier voit son propre +2.
    expect(match.privateView(other).hasBoost).toBe(true);

    const before = allViews(match);
    expect(match.playCard(me, 1, 'CANCEL')).toBe(false);
    expect(allViews(match)).toStrictEqual(before);
  });

  test('après un REVEAL, la carte verrouillée est montrée à ce seul joueur', () => {
    const match = afterReveal();
    match.advance(30_000);
    expect(match.playCard(other, 1, 'DOUBLE')).toBe(true);

    // La vue complète ne dit pas que cette carte aura le +2.
    expect(match.privateView(me)).toStrictEqual({ ...waitingView, opponentCard: 'DOUBLE' });
    expect(match.privateView(other)).toStrictEqual({
      slot: other,
      hand: ['REMOVAL', 'REVEAL', 'REVERSE', 'CANCEL', 'BEATER'],
      playedCard: 'DOUBLE',
      opponentCard: null,
      hasBoost: false,
      isCardRandom: false,
    });
    expect(match.publicView()).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { [me]: choosing(0), [other]: played(1) },
      rounds: [{ [me]: 'HIDDEN', [other]: 'BOOST' }],
    });

    const before = allViews(match);
    expect(match.playCard(other, 1, 'BEATER')).toBe(false);
    expect(allViews(match)).toStrictEqual(before);

    expect(match.playCard(me, 1, 'CANCEL')).toBe(true);
    expect(match.publicView().revealedRound).toStrictEqual({
      [me]: shown('CANCEL', 5),
      [other]: cancelled('DOUBLE', 6),
      winner: other,
      reason: 'HIGHEST_VALUE',
      points: 1,
    });
    expect(match.privateView(me).opponentCard).toBeNull();

    // L'effet ne dure qu'une manche.
    endReveal(match);
    expect(match.publicView().players).toMatchObject({
      [me]: { mustPlay: true },
      [other]: { mustPlay: true },
    });
    match.playCard(other, 2, 'BEATER');
    expect(match.privateView(me).opponentCard).toBeNull();
  });

  test('après un REVEAL, chacun a 45 secondes, puis une carte au hasard', () => {
    const match = afterReveal(pickLast);
    match.advance(44_999);
    expect(match.privateView(me)).toStrictEqual(waitingView);

    // Carte tirée pour l'adversaire : elle est montrée comme une carte posée.
    match.advance(1);
    expect(match.privateView(me)).toStrictEqual({ ...waitingView, opponentCard: 'BEATER' });
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { [me]: { hasPlayed: false, mustPlay: true }, [other]: { hasPlayed: true } },
    });

    match.advance(44_999);
    expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 1 });
    match.advance(1);
    expect(match.publicView().revealedRound).toStrictEqual({
      [me]: shown('BEATER', 7),
      [other]: shown('BEATER', 9),
      winner: other,
      reason: 'HIGHEST_VALUE',
      points: 1,
    });
  });

  test("après un REVEAL, un coup arrivé à la fin du temps de l'adversaire est refusé", () => {
    const match = afterReveal(pickLast);
    match.advance(45_000);

    // La manche est la même : seule la carte déjà tirée bloque ce coup.
    const before = allViews(match);
    expect(match.playCard(other, 1, 'DOUBLE')).toBe(false);
    expect(allViews(match)).toStrictEqual(before);

    match.advance(45_000);
    expect(match.playCard(me, 1, 'DOUBLE')).toBe(false);
    expect(match.publicView().revealedRound?.[me].card).toBe('BEATER');
  });

  test('REVEAL annulé par CANCEL : personne ne voit de carte', () => {
    const match = startMatch();
    playRounds(match, me, [['REVEAL', 'CANCEL']]);
    expect(match.publicView().players).toMatchObject({
      [me]: { mustPlay: true },
      [other]: { mustPlay: true },
    });

    const before = match.privateView(me);
    expect(match.playCard(other, 1, 'DOUBLE')).toBe(true);
    expect(match.privateView(me)).toStrictEqual(before);
  });

  test('deux REVEAL : personne ne voit de carte', () => {
    const match = startMatch();
    playRounds(match, me, [['REVEAL', 'REVEAL']]);

    const before = match.privateView(me);
    expect(match.playCard(other, 1, 'DOUBLE')).toBe(true);
    expect(match.privateView(me)).toStrictEqual(before);
    expect(match.playCard(me, 1, 'CANCEL')).toBe(true);
  });

  test("l'absence met en pause chacun des deux temps d'un REVEAL", () => {
    const match = afterReveal();
    match.advance(10_000);
    match.setConnected(me, false);
    match.advance(20_000);
    expect(match.publicView().secondsLeft).toBe(35);

    // Le joueur présent pose pendant l'absence : les 45 secondes de l'absent l'attendent.
    expect(match.playCard(other, 1, 'DOUBLE')).toBe(true);
    match.advance(20_000);
    expect(match.publicView().secondsLeft).toBe(45);
    expect(match.privateView(me).opponentCard).toBe('DOUBLE');

    match.setConnected(me, true);
    match.advance(5_000);
    match.setConnected(other, false);
    match.advance(20_000);
    expect(match.publicView().secondsLeft).toBe(40);
  });
});

describe.each(SEATS)('carte de $me tirée au hasard', ({ me, other }) => {
  /** Ce que `me`, puis `other`, apprennent sur leur propre carte. */
  const randoms = (match: Match) => [
    match.privateView(me).isCardRandom,
    match.privateView(other).isCardRandom,
  ];
  /** Le tirage prend REMOVAL, première carte de la main. `other` a posé `otherCard`. */
  const drawnAgainst = (otherCard: Card) => {
    const match = startMatch();
    match.playCard(other, 0, otherCard);
    match.advance(45_000);
    expect(match.publicView()).toMatchObject({
      phase: 'REVEALING',
      revealedRound: { [me]: { card: 'REMOVAL' }, [other]: { card: otherCard } },
    });
    expect(randoms(match)).toEqual([true, false]);
    return match;
  };
  /** `other` a joué REVEAL : `me` pose donc en premier, et `other` voit sa carte. */
  const beforeFirstPlay = () => {
    const match = startMatch();
    playRounds(match, me, [['BOOST', 'REVEAL']]);
    return match;
  };
  const drawnThenSeen = () => {
    const match = beforeFirstPlay();
    match.advance(45_000);
    expect(match.publicView().phase).toBe('PLAYING');
    expect(match.privateView(other).opponentCard).toBe('REMOVAL');
    expect(randoms(match)).toEqual([true, false]);
    return match;
  };

  test("lui seul l'apprend, jusqu'à la fin de la révélation", () => {
    const match = drawnAgainst('CANCEL');
    match.advance(3_999);
    expect(match.publicView().phase).toBe('REVEALING');
    expect(randoms(match)).toEqual([true, false]);
    match.advance(1);
    expect(match.publicView().phase).toBe('PLAYING');
    expect(randoms(match)).toEqual([false, false]);
  });

  test('les deux en retard : chacun le sait, puis plus rien à la manche suivante', () => {
    const match = startMatch();
    match.advance(44_999);
    expect(randoms(match)).toEqual([false, false]);
    match.advance(1);
    expect(randoms(match)).toEqual([true, true]);
    endReveal(match);
    expect(randoms(match)).toEqual([false, false]);
    reveal(match, me, 'DOUBLE', 'CANCEL');
    expect(randoms(match)).toEqual([false, false]);
  });

  test('une pose normale ne le signale jamais, même juste avant la fin du temps', () => {
    const match = startMatch();
    match.advance(44_999);
    match.playCard(me, 0, 'DOUBLE');
    expect(randoms(match)).toEqual([false, false]);
    match.playCard(other, 0, 'CANCEL');
    expect(randoms(match)).toEqual([false, false]);
    match.advance(1);
    expect(randoms(match)).toEqual([false, false]);
  });

  test('après un REVEAL : le premier est tiré au hasard, le second pose', () => {
    const match = drawnThenSeen();
    match.playCard(other, 1, 'CANCEL');
    expect(match.publicView().phase).toBe('REVEALING');
    expect(randoms(match)).toEqual([true, false]);
    endReveal(match);
    expect(randoms(match)).toEqual([false, false]);
  });

  test('après un REVEAL : le premier pose, le second est tiré au hasard', () => {
    const match = beforeFirstPlay();
    match.playCard(me, 1, 'DOUBLE');
    match.advance(44_999);
    expect(randoms(match)).toEqual([false, false]);
    match.advance(1);
    expect(match.publicView().phase).toBe('REVEALING');
    expect(randoms(match)).toEqual([false, true]);
    endReveal(match);
    expect(randoms(match)).toEqual([false, false]);
  });

  test('après un REVEAL : les deux sont tirés au hasard, chacun à son tour', () => {
    const match = drawnThenSeen();
    match.advance(45_000);
    expect(match.publicView().phase).toBe('REVEALING');
    expect(randoms(match)).toEqual([true, true]);
    endReveal(match);
    expect(randoms(match)).toEqual([false, false]);
  });

  test.each([
    ['pendant la révélation', 0, () => drawnAgainst('CANCEL')],
    ["pendant que l'adversaire voit la carte", 1, drawnThenSeen],
  ])('un coup arrivé trop tard ne change rien : %s', (_case, round, createMatch) => {
    const match = createMatch();
    const before = allViews(match);
    expect(match.playCard(me, round, 'DOUBLE')).toBe(false);
    expect(allViews(match)).toStrictEqual(before);
    expect(randoms(match)).toEqual([true, false]);
  });

  test.each([
    ['du joueur concerné', me],
    ["de l'adversaire", other],
  ])("une absence %s pendant la révélation ne l'efface pas", (_case, absentSlot) => {
    const match = drawnAgainst('CANCEL');
    match.setConnected(absentSlot, false);
    match.advance(60_000);
    expect(match.publicView().phase).toBe('REVEALING');
    expect(randoms(match)).toEqual([true, false]);
    match.setConnected(absentSlot, true);
    expect(randoms(match)).toEqual([true, false]);
    endReveal(match);
    expect(randoms(match)).toEqual([false, false]);
  });

  test('la fin de la dernière révélation le retire', () => {
    const match = drawnAgainst('BEATER');
    endReveal(match);
    expect(match.publicView().result).toStrictEqual({ winner: me, reason: 'REMOVAL' });
    expect(randoms(match)).toEqual([false, false]);
  });

  describe.each([
    ['pendant la révélation', () => drawnAgainst('CANCEL')],
    ["pendant que l'adversaire voit la carte", drawnThenSeen],
  ])('partie interrompue %s', (_moment, createMatch) => {
    test.each<[string, (match: Match) => void]>([
      ['son départ', (match) => match.leave(me)],
      ["départ de l'adversaire", (match) => match.leave(other)],
      [
        'absence épuisée',
        (match) => {
          match.setConnected(me, false);
          match.advance(75_000);
        },
      ],
      [
        'partie annulée',
        (match) => {
          match.setConnected(me, false);
          match.setConnected(other, false);
          match.advance(30_000);
        },
      ],
    ])('%s : plus rien ne le signale', (_case, interrupt) => {
      const match = createMatch();
      interrupt(match);
      expect(match.publicView().phase).toBe('FINISHED');
      expect(randoms(match)).toEqual([false, false]);
    });
  });

  test("l'adversaire voit exactement la même chose qu'après une pose", () => {
    const seenByOther = (match: Match) => [match.publicView(), match.privateView(other)];

    const chosen = startMatch();
    chosen.playCard(other, 0, 'CANCEL');
    chosen.advance(44_999);
    chosen.playCard(me, 0, 'REMOVAL');
    expect(seenByOther(drawnAgainst('CANCEL'))).toStrictEqual(seenByOther(chosen));

    const chosenThenSeen = beforeFirstPlay();
    chosenThenSeen.advance(44_999);
    chosenThenSeen.playCard(me, 1, 'REMOVAL');
    expect(seenByOther(drawnThenSeen())).toStrictEqual(seenByOther(chosenThenSeen));
  });
});

describe.each(SEATS)(
  'choix après avoir vu la carte adverse, du point de vue de $me',
  ({ me, other }) => {
    /** `me` voit DOUBLE, posée par `other`, et doit choisir. */
    const choosingAfterReveal = () => {
      const match = startMatch();
      playRounds(match, me, [['REVEAL', 'BOOST']]);
      expect(match.playCard(other, 1, 'DOUBLE')).toBe(true);
      expect(match.privateView(me).opponentCard).toBe('DOUBLE');
      return match;
    };

    test('un départ fait perdre aussitôt', () => {
      const match = choosingAfterReveal();
      match.leave(me);
      expect(match.publicView()).toMatchObject({
        phase: 'FINISHED',
        result: { winner: other, reason: 'FORFEIT' },
      });
    });

    test('un retour ne redonne pas 45 secondes', () => {
      const match = choosingAfterReveal();
      match.advance(10_000);
      match.setConnected(me, false);
      match.advance(20_000);
      match.setConnected(me, true);
      expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 35 });
    });
  },
);

describe.each(SEATS)('absences et départs du point de vue de $me', ({ me, other }) => {
  const resultOf = (match: Match) => match.publicView().result;
  /** Dernière révélation : le moteur a déjà donné la victoire à `me`. */
  const wonByMe = () => {
    const match = startMatch();
    reveal(match, me, 'REMOVAL', 'BEATER');
    return match;
  };
  const engineResult = { winner: me, reason: 'REMOVAL' };

  test("l'absence arrête le minuteur, qui reprend au temps restant", () => {
    const match = startMatch();
    match.advance(10_000);
    match.setConnected(me, false);
    match.advance(60_500);
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      secondsLeft: 35,
      players: {
        [me]: { isConnected: false, absenceSecondsLeft: 15 },
        [other]: { isConnected: true, absenceSecondsLeft: 75 },
      },
    });

    match.setConnected(me, true);
    match.advance(34_999);
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      secondsLeft: 1,
      players: { [me]: { isConnected: true, absenceSecondsLeft: 15 } },
    });
    match.advance(1);
    expect(match.publicView().phase).toBe('REVEALING');
  });

  test("l'absent perd à 75 secondes pile", () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(74_999);
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      players: { [me]: { absenceSecondsLeft: 1 } },
    });
    match.advance(1);
    expect(match.publicView()).toMatchObject({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { [me]: { absenceSecondsLeft: 0 } },
      result: { winner: other, reason: 'DISCONNECTION' },
    });
  });

  test("les absences s'additionnent, d'une manche à l'autre", () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(40_000);
    match.setConnected(me, true);
    playRounds(match, me, [['DOUBLE', 'REMOVAL']]);

    match.setConnected(me, false);
    match.advance(34_999);
    expect(match.publicView().phase).toBe('PLAYING');
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'DISCONNECTION' });
  });

  test("le joueur présent peut poser sa carte pendant l'absence", () => {
    const match = startMatch();
    match.setConnected(me, false);
    expect(match.playCard(other, 0, 'DOUBLE')).toBe(true);
    match.advance(50_000);
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      players: { [other]: { hasPlayed: true } },
    });
  });

  test("l'absence met la révélation en pause", () => {
    const match = startMatch();
    reveal(match, me, 'DOUBLE', 'REMOVAL');
    match.advance(1_000);
    match.setConnected(me, false);
    match.advance(60_000);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 3 });

    match.setConnected(me, true);
    match.advance(2_999);
    expect(match.publicView().phase).toBe('REVEALING');
    match.advance(1);
    expect(match.publicView().phase).toBe('PLAYING');
  });

  test("l'absence peut faire perdre pendant une révélation ordinaire", () => {
    const match = startMatch();
    reveal(match, me, 'DOUBLE', 'REMOVAL');
    match.setConnected(me, false);
    match.advance(75_000);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'DISCONNECTION' });
    // La perdante est recachée, comme après une révélation complète.
    expect(match.publicView().rounds).toStrictEqual([{ [me]: 'DOUBLE', [other]: 'HIDDEN' }]);
  });

  test('deux absents : la partie est annulée à 30 secondes pile', () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(10_000);
    match.setConnected(other, false);
    match.advance(29_999);
    expect(match.publicView()).toMatchObject({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { [me]: { absenceSecondsLeft: 36 }, [other]: { absenceSecondsLeft: 46 } },
    });
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: 'NONE', reason: 'BOTH_ABSENT' });
  });

  test('deux absents : celui qui épuise ses 75 secondes avant perd', () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(45_001);
    match.setConnected(other, false);
    match.advance(29_998);
    expect(match.publicView().phase).toBe('PLAYING');
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'DISCONNECTION' });
  });

  test('30 secondes et fin des 75 secondes au même instant : partie annulée', () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(45_000);
    match.setConnected(other, false);
    match.advance(30_000);
    expect(resultOf(match)).toStrictEqual({ winner: 'NONE', reason: 'BOTH_ABSENT' });
  });

  test("un saut s'arrête à la fin des 75 secondes d'un seul absent", () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(100_000);
    expect(match.publicView()).toMatchObject({
      phase: 'FINISHED',
      players: { [me]: { absenceSecondsLeft: 0 }, [other]: { absenceSecondsLeft: 75 } },
      result: { winner: other, reason: 'DISCONNECTION' },
    });
  });

  test("un saut s'arrête aux 75 secondes d'un joueur, avant les 30 secondes à deux", () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(45_500);
    match.setConnected(other, false);
    match.advance(29_000);
    expect(match.publicView().phase).toBe('PLAYING');
    match.advance(1_000);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'DISCONNECTION' });
  });

  test("un saut s'arrête aux 30 secondes à deux, avant les 75 secondes d'un joueur", () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.advance(44_500);
    match.setConnected(other, false);
    match.advance(100_000);
    expect(match.publicView()).toMatchObject({
      phase: 'FINISHED',
      players: { [me]: { absenceSecondsLeft: 1 }, [other]: { absenceSecondsLeft: 45 } },
      result: { winner: 'NONE', reason: 'BOTH_ABSENT' },
    });
  });

  test('deux absents pendant une révélation ordinaire : partie annulée à 30 secondes', () => {
    const match = startMatch();
    reveal(match, me, 'DOUBLE', 'REMOVAL');
    match.setConnected(me, false);
    match.setConnected(other, false);
    match.advance(29_999);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 4 });
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: 'NONE', reason: 'BOTH_ABSENT' });
  });

  test('chaque double absence repart de 30 secondes', () => {
    const match = startMatch();
    match.setConnected(me, false);
    match.setConnected(other, false);
    match.advance(20_000);
    match.setConnected(me, true);
    match.advance(5_000);
    match.setConnected(me, false);
    // Un signal de déconnexion répété ne relance pas le compteur.
    match.advance(10_000);
    match.setConnected(me, false);

    match.advance(19_999);
    expect(match.publicView().phase).toBe('PLAYING');
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: 'NONE', reason: 'BOTH_ABSENT' });
  });

  test('les deux 75 secondes épuisées au même instant : partie annulée', () => {
    const match = startMatch();
    for (const slot of [me, other]) {
      match.setConnected(slot, false);
      match.advance(50_000);
      match.setConnected(slot, true);
    }
    match.setConnected(me, false);
    match.setConnected(other, false);
    match.advance(24_999);
    expect(match.publicView().phase).toBe('PLAYING');
    match.advance(1);
    expect(resultOf(match)).toStrictEqual({ winner: 'NONE', reason: 'BOTH_ABSENT' });
  });

  test("avant le début, l'absence est retenue sans être décomptée", () => {
    const match = new Match(pickFirst);
    match.setConnected(me, false);
    match.advance(100_000);
    match.leave(me);
    expect(match.publicView()).toMatchObject({
      phase: 'WAITING',
      secondsLeft: 0,
      players: { [me]: { isConnected: false, absenceSecondsLeft: 75 } },
    });

    match.start();
    match.advance(75_000);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'DISCONNECTION' });
  });

  test.each([
    [
      'pendant la pose',
      () => {
        const match = startMatch();
        match.advance(3_000);
        return match;
      },
    ],
    [
      'pendant la révélation',
      () => {
        const match = startMatch();
        match.advance(3_000);
        reveal(match, me, 'DOUBLE', 'REMOVAL');
        return match;
      },
    ],
    [
      "après un REVEAL, avant la pose de l'adversaire",
      () => {
        const match = startMatch();
        playRounds(match, me, [['REVEAL', 'BOOST']]);
        return match;
      },
    ],
  ])('un départ fait perdre aussitôt : %s', (_case, createMatch) => {
    const match = createMatch();
    match.leave(me);
    expect(match.publicView()).toMatchObject({
      phase: 'FINISHED',
      secondsLeft: 0,
      result: { winner: other, reason: 'FORFEIT' },
    });
  });

  test("un départ fait perdre, même si l'adversaire est absent", () => {
    const match = startMatch();
    match.advance(3_000);
    match.setConnected(other, false);
    match.leave(me);
    expect(resultOf(match)).toStrictEqual({ winner: other, reason: 'FORFEIT' });
  });

  test('un résultat déjà acquis ne change plus : départ', () => {
    for (const slot of [me, other]) {
      const match = wonByMe();
      match.leave(slot);
      expect(resultOf(match)).toStrictEqual(engineResult);
    }
  });

  test.each([
    ['du gagnant', me],
    ['du perdant', other],
  ])('un résultat déjà acquis ne change plus : absence %s', (_case, absentSlot) => {
    const match = wonByMe();
    match.setConnected(absentSlot, false);
    match.advance(74_999);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 4 });
    match.advance(1);
    expect(resultOf(match)).toStrictEqual(engineResult);
  });

  test('un résultat déjà acquis ne change plus : double absence', () => {
    const match = wonByMe();
    match.setConnected(me, false);
    match.setConnected(other, false);
    match.advance(29_999);
    expect(match.publicView().phase).toBe('REVEALING');
    match.advance(1);
    expect(resultOf(match)).toStrictEqual(engineResult);
  });

  test("la dernière manche s'arrête aussi pendant une absence, puis se termine", () => {
    const match = startMatch();
    playRounds(match, me, [
      ['REMOVAL', 'REMOVAL'],
      ['REVEAL', 'REVEAL'],
      ['REVERSE', 'REVERSE'],
      ['BEATER', 'BEATER'],
      ['DOUBLE', 'DOUBLE'],
      ['CANCEL', 'CANCEL'],
    ]);
    match.setConnected(me, false);
    match.advance(50_000);
    expect(match.publicView()).toMatchObject({ phase: 'PLAYING', secondsLeft: 45 });

    match.setConnected(me, true);
    match.advance(45_000);
    match.setConnected(other, false);
    match.advance(10_000);
    expect(match.publicView()).toMatchObject({ phase: 'REVEALING', secondsLeft: 4 });
    match.setConnected(other, true);
    match.advance(4_000);
    expect(resultOf(match)).toStrictEqual({ winner: 'DRAW', reason: 'NO_CARDS_LEFT' });
  });

  test.each<[string, (match: Match) => void]>([
    ['départ', (match) => match.leave(other)],
    [
      'absence',
      (match) => {
        match.setConnected(other, false);
        match.advance(75_000);
      },
    ],
    [
      'double absence',
      (match) => {
        match.setConnected(me, false);
        match.setConnected(other, false);
        match.advance(30_000);
      },
    ],
  ])('une carte posée ne sort jamais si la partie est interrompue : %s', (_case, interrupt) => {
    // Avec REVEAL : la carte était visible de `me`, elle ne doit plus l'être.
    const seen = startMatch();
    playRounds(seen, me, [['REVEAL', 'BOOST']]);
    seen.playCard(other, 1, 'DOUBLE');
    expect(seen.privateView(me).opponentCard).toBe('DOUBLE');
    interrupt(seen);
    expect(seen.publicView().phase).toBe('FINISHED');
    expect(seen.privateView(me).opponentCard).toBeNull();
    expect(cardsIn(seen.publicView())).toEqual(['BOOST']);

    // Sans REVEAL : la vue privée de `me` ne bouge pas.
    const hidden = startMatch();
    const before = hidden.privateView(me);
    hidden.playCard(other, 0, 'DOUBLE');
    interrupt(hidden);
    expect(hidden.publicView().phase).toBe('FINISHED');
    expect(hidden.privateView(me)).toStrictEqual(before);
    expect(cardsIn(hidden.publicView())).toEqual([]);
  });

  test.each<[string, () => Match]>([
    [
      'fin normale',
      () => {
        const match = wonByMe();
        endReveal(match);
        return match;
      },
    ],
    [
      'départ',
      () => {
        const match = startMatch();
        match.leave(me);
        return match;
      },
    ],
    [
      'absence',
      () => {
        const match = startMatch();
        match.setConnected(me, false);
        match.advance(75_000);
        return match;
      },
    ],
  ])('après la fin, plus rien ne change : %s', (_case, createMatch) => {
    const match = createMatch();
    const before = allViews(match);
    const actions = [
      () => match.start(),
      () => match.playCard(me, match.publicView().rounds.length, 'DOUBLE'),
      () => match.setConnected(me, true),
      () => match.setConnected(other, false),
      () => match.advance(100_000),
      () => match.leave(me),
      () => match.leave(other),
    ];
    for (const action of actions) {
      action();
      expect(allViews(match)).toStrictEqual(before);
    }
  });
});

test('un long saut donne le même résultat que de petits pas', () => {
  // Manche 1 : REVEAL contre DOUBLE. Le reste est tiré au hasard, y compris les deux temps du REVEAL.
  const createMatch = () => {
    const draws = [1, 3, 4, 0, 2, 5, 1, 3];
    let count = 0;
    return startMatch((max) => (draws[count++ % draws.length] ?? 0) % max);
  };
  const byJump = (match: Match, ms: number) => match.advance(ms);
  const bySteps = (stepMs: number) => (match: Match, ms: number) => {
    for (let left = ms; left > 0; left -= stepMs) match.advance(Math.min(stepMs, left));
  };
  /** Avance de `ms`, avec une absence puis une double absence en chemin. */
  const play = (ms: number, advance: (match: Match, ms: number) => void) => {
    const match = createMatch();
    advance(match, 47_000);
    match.setConnected('PLAYER_1', false);
    advance(match, 12_345);
    match.setConnected('PLAYER_2', false);
    advance(match, 20_000);
    match.setConnected('PLAYER_1', true);
    match.setConnected('PLAYER_2', true);
    advance(match, ms);
    return allViews(match);
  };

  const phases = new Set<string>();
  for (const ms of [1, 2_000, 46_999, 47_000, 60_000, 92_000, 96_000, 200_000, 400_000]) {
    const expected = play(ms, byJump);
    phases.add((expected[0] as GameView).phase);
    expect(play(ms, bySteps(1))).toStrictEqual(expected);
    expect(play(ms, bySteps(777))).toStrictEqual(expected);
  }
  expect([...phases].sort()).toEqual(['FINISHED', 'PLAYING', 'REVEALING']);

  // Le scénario passe bien par un REVEAL actif : PLAYER_2 pose en premier.
  const match = createMatch();
  match.advance(45_000 + 4_000);
  expect(match.publicView().players).toMatchObject({
    PLAYER_1: { mustPlay: false },
    PLAYER_2: { mustPlay: true },
  });
});
