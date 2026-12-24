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

type RandomInt = (max: number) => number;
/** Les deux extrémités du tirage : première et dernière carte de la main. */
const pickFirst: RandomInt = () => 0;
const pickLast: RandomInt = (max) => max - 1;

function startMatch(randomInt: RandomInt = pickFirst): Match {
  const match = new Match(randomInt);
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
  return { nickname: '', isConnected: true, absenceSecondsLeft: 75, ...view };
}

const choosing = (score: number) => player({ score, hasPlayed: false, mustPlay: true });
const played = (score: number) => player({ score, hasPlayed: true, mustPlay: false });
const idle = (score: number) => player({ score, hasPlayed: false, mustPlay: false });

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
        [me]: { card: 'DOUBLE', finalValue: 4 },
        [other]: { card: 'REVEAL', finalValue: 2 },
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

    endReveal(match);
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
      secondsLeft: 4,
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
        [me]: { card: 'REMOVAL', finalValue: 1 },
        [other]: { card: 'BEATER', finalValue: 7 },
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
      [me]: { card: 'DOUBLE', finalValue: 6 },
      [other]: { card: 'CANCEL', finalValue: 5 },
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
    PLAYER_1: { card: 'BEATER', finalValue: 7 },
    PLAYER_2: { card: 'BEATER', finalValue: 7 },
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
      [me]: { card: 'CANCEL', finalValue: 5 },
      [other]: { card: 'DOUBLE', finalValue: 6 },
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
      [me]: { card: 'BEATER', finalValue: 7 },
      [other]: { card: 'BEATER', finalValue: 9 },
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
    ['pendant la pose', () => startMatch()],
    [
      'pendant la révélation',
      () => {
        const match = startMatch();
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
