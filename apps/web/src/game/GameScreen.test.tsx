// @vitest-environment jsdom
import {
  type Card,
  CARD_VALUES,
  CARDS,
  type FinishedGameView,
  type GameResult,
  type GameView,
  type PlayerSlot,
  type PlayerView,
  type PrivateView,
  type RevealedRound,
  type RevealingGameView,
  type SettledRound,
} from '@slayers-remains/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cardName } from '../theme/cards';
import { THEMES } from '../theme/themes';
import { GameScreen } from './GameScreen';
import { opponentOf } from './slots';
import { FINISHED, PLAYING, privateView, REVEALING, withPlayers } from './test-helpers';

/** Vide la mémoire de tout ce qui n'est plus utilisé. */
async function collectGarbage(): Promise<void> {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  // Un objet reste en mémoire jusqu'à la fin de la tâche qui l'a créé.
  await new Promise((resolve) => setTimeout(resolve, 0));
  collect();
}

const SLOTS: PlayerSlot[] = ['PLAYER_1', 'PLAYER_2'];
const TO_PLAY = { mustPlay: true, hasPlayed: false };
const POSED = { mustPlay: false, hasPlayed: true };
const WAITS = { mustPlay: false, hasPlayed: false };
const RANDOM = 'Temps écoulé : ta carte a été tirée au hasard.';
const BOTH_HIDDEN: SettledRound = { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' };

afterEach(cleanup);

/** Vue vue par `slot` : `me` et `opponent` vont à la bonne place. */
function sides<View extends GameView>(
  view: View,
  slot: PlayerSlot,
  me: Partial<PlayerView>,
  opponent: Partial<PlayerView> = {},
): View {
  return slot === 'PLAYER_1' ? withPlayers(view, me, opponent) : withPlayers(view, opponent, me);
}

/** Manche gagnée par `winner`. */
const won = (winner: PlayerSlot, card: Card): SettledRound =>
  winner === 'PLAYER_1'
    ? { PLAYER_1: card, PLAYER_2: 'HIDDEN' }
    : { PLAYER_1: 'HIDDEN', PLAYER_2: card };

const without = (...cards: Card[]) => CARDS.filter((card) => !cards.includes(card));

/** Révélation vue par `slot`. */
function reveal(
  slot: PlayerSlot,
  me: Partial<RevealedRound['PLAYER_1']> & { card: Card },
  opponent: Partial<RevealedRound['PLAYER_1']> & { card: Card },
  outcome: Pick<RevealedRound, 'winner' | 'reason' | 'points'>,
): RevealingGameView {
  const complete = (shown: typeof me) => ({
    finalValue: CARD_VALUES[shown.card],
    isPowerCancelled: false,
    ...shown,
  });
  const [mine, theirs] = [complete(me), complete(opponent)];
  const cards =
    slot === 'PLAYER_1'
      ? { PLAYER_1: mine, PLAYER_2: theirs }
      : { PLAYER_1: theirs, PLAYER_2: mine };
  return { ...REVEALING, rounds: [], revealedRound: { ...cards, ...outcome } };
}

function show(game: GameView, mine: PrivateView, isOnline = true) {
  const onPlay = vi.fn<(card: Card) => void>();
  const element = (g: GameView, m: PrivateView, online: boolean) => (
    <GameScreen game={g} mine={m} isOnline={online} onPlay={onPlay} />
  );
  const { rerender } = render(element(game, mine, isOnline));
  return {
    onPlay,
    update: (g: GameView, m: PrivateView, online = true) => rerender(element(g, m, online)),
  };
}

const query = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`« ${selector} » introuvable`);
  return element;
};
const message = () => query('.message');
const messageLines = () => [...message().children].map((child) => child.textContent);
const board = () => query('.board');
const row = (name: 'Toi' | 'Ton adversaire') => screen.getByRole('region', { name });
/** Texte lu pour chaque emplacement d'une ligne. */
const slotTexts = (name: 'Toi' | 'Ton adversaire') =>
  [...row(name).querySelectorAll('li .visually-hidden')].map((text) => text.textContent);
const slotText = (name: 'Toi' | 'Ton adversaire', round: number) => slotTexts(name)[round - 1];
const slotHtml = (name: 'Toi' | 'Ton adversaire', round: number) =>
  row(name).querySelectorAll('li')[round - 1]?.innerHTML ?? '';
/** Adresses des dessins, sans le dossier commun. */
const drawings = (parent: Element) =>
  [...parent.querySelectorAll('img')].map((image) =>
    image.getAttribute('src')?.replace('/src/assets/', ''),
  );
const button = (name: string) => screen.getByRole('button', { name });
const poseButton = () => screen.queryByRole('button', { name: 'Poser cette carte' });
const handNames = () =>
  [...document.querySelectorAll('.hand-cards button')].map((card) => card.textContent);
const pressed = () =>
  [...document.querySelectorAll('[aria-pressed="true"]')].map((card) => card.textContent);

/** Tous les noms et identifiants de cartes, dans tous les univers. */
const CARD_WORDS = [
  ...CARDS,
  ...THEMES.flatMap((theme) => CARDS.map((card) => cardName(card, theme))),
];
function expectNoCard(html: string): void {
  for (const word of CARD_WORDS) expect(html).not.toContain(word);
  expect(html).not.toMatch(/valeur/i);
  // Les seuls dessins permis sont les dos et les décors.
  for (const [, src] of html.matchAll(/src="([^"]*)"/g)) {
    expect(src).toMatch(/^\/src\/assets\/(cards\/[a-z-]+\/back|sceneries\/[a-z-]+)\.svg$/);
  }
}

describe.each(SLOTS)('messages, %s', (slot) => {
  const mine = privateView(slot);

  test.each<[string, Partial<PlayerView>, Partial<PlayerView>, Partial<PrivateView>, string[]]>([
    ['à lui de jouer', TO_PLAY, TO_PLAY, {}, ['À toi de jouer', 'Choisis une carte dans ta main.']],
    [
      "l'adversaire a posé",
      TO_PLAY,
      POSED,
      {},
      ['À toi de jouer', 'Ton adversaire a posé sa carte.'],
    ],
    ['il a posé, de dos', POSED, TO_PLAY, {}, ['Carte posée', 'Ton adversaire choisit la sienne.']],
    [
      'il a posé, carte vue',
      POSED,
      TO_PLAY,
      { playedCard: 'DOUBLE' },
      ['Carte posée', 'Ton adversaire voit ta carte et choisit la sienne.'],
    ],
    [
      'il verra la carte adverse',
      WAITS,
      TO_PLAY,
      {},
      ['Ton adversaire pose en premier', 'Tu verras sa carte, puis tu choisiras la tienne.'],
    ],
    [
      'il voit la carte adverse',
      TO_PLAY,
      POSED,
      { opponentCard: 'DOUBLE' },
      ['Tu vois la carte adverse', 'Elle est verrouillée. Choisis ta réponse.'],
    ],
    [
      'il sera vu',
      TO_PLAY,
      WAITS,
      {},
      ['À toi de poser en premier', 'Ton adversaire verra ta carte avant de choisir.'],
    ],
    [
      'adversaire coupé',
      TO_PLAY,
      { ...TO_PLAY, isConnected: false },
      {},
      [
        ...['À toi de jouer', 'Choisis une carte dans ta main.'],
        "Ton adversaire est déconnecté. Le jeu est en pause. S'il ne revient pas à temps, tu gagnes.",
      ],
    ],
    [
      'il a posé, adversaire coupé',
      POSED,
      { ...TO_PLAY, isConnected: false },
      {},
      [
        ...['Carte posée', 'Ton adversaire choisit la sienne.'],
        "Ton adversaire est déconnecté. Le jeu est en pause. S'il ne revient pas à temps, tu gagnes.",
      ],
    ],
    [
      'carte tirée au hasard, de dos',
      POSED,
      TO_PLAY,
      { isCardRandom: true },
      ['Carte posée', RANDOM, 'Ton adversaire choisit la sienne.'],
    ],
    [
      'carte tirée au hasard, vue',
      POSED,
      TO_PLAY,
      { isCardRandom: true, playedCard: 'DOUBLE' },
      ['Carte posée', RANDOM, 'Ton adversaire voit ta carte et choisit la sienne.'],
    ],
    [
      "carte tirée au hasard à la manche d'avant, vue privée en retard",
      TO_PLAY,
      TO_PLAY,
      { isCardRandom: true },
      ['À toi de jouer', 'Choisis une carte dans ta main.'],
    ],
    [
      // Rien n'est reçu de plus : le tirage adverse ne se voit pas.
      "carte de l'adversaire tirée au hasard",
      TO_PLAY,
      POSED,
      { opponentCard: 'DOUBLE' },
      ['Tu vois la carte adverse', 'Elle est verrouillée. Choisis ta réponse.'],
    ],
  ])('%s', (_case, me, opponent, privateFields, expected) => {
    show(sides(PLAYING, slot, me, opponent), { ...mine, ...privateFields });
    expect(messageLines()).toEqual(expected);
    expect(message().getAttribute('role')).toBe('status');
    // Le message ne nomme jamais la carte, même quand elle est visible sur le plateau.
    expectNoCard(message().outerHTML);
  });

  test.each<[string, 'me' | 'opponent' | 'DRAW', RevealedRound['reason'], number, string[]]>([
    [
      'gagnée',
      'me',
      'HIGHEST_VALUE',
      1,
      ['Tu gagnes la manche', 'La plus haute valeur gagne.', '+1 point'],
    ],
    [
      'gagnée avec 2 points',
      'me',
      'LOWEST_VALUE',
      2,
      ['Tu gagnes la manche', 'Manche inversée : la plus petite valeur gagne.', '+2 points'],
    ],
    [
      'perdue',
      'opponent',
      'HIGHEST_VALUE',
      2,
      [
        ...['Ton adversaire gagne la manche', 'La plus haute valeur gagne.'],
        '+2 points pour ton adversaire',
      ],
    ],
    ['égalité', 'DRAW', 'TIE', 0, ['Égalité', 'Valeurs égales : personne ne marque.']],
    [
      'partie gagnée',
      'me',
      'REMOVAL',
      0,
      ['Tu gagnes la manche', 'La partie est gagnée sur ce coup.'],
    ],
    [
      'partie perdue',
      'opponent',
      'REMOVAL',
      0,
      ['Ton adversaire gagne la manche', 'La partie est perdue sur ce coup.'],
    ],
  ])('révélation : %s', (_case, who, reason, points, expected) => {
    const winner = who === 'DRAW' ? who : who === 'me' ? slot : opponentOf(slot);
    // Les cartes ne correspondent pas toujours au résultat : le front ne doit croire que le serveur.
    const game = reveal(slot, { card: 'REVEAL' }, { card: 'BOOST' }, { winner, reason, points });
    show(sides(game, slot, { theme: 1 }, { theme: 2 }), mine);
    expect(messageLines()).toEqual([
      ...expected,
      'Ta carte : Extraterrestre, valeur 2. Carte adverse : Banquier, valeur 6.',
    ]);
  });

  test("révélation avec l'adversaire coupé : le résultat, puis la pause, sans promesse", () => {
    const game = reveal(
      slot,
      { card: 'BOOST' },
      { card: 'REVEAL' },
      { winner: slot, reason: 'HIGHEST_VALUE', points: 1 },
    );
    show(sides(game, slot, POSED, { ...POSED, isConnected: false }), mine);
    expect(messageLines()).toEqual([
      'Tu gagnes la manche',
      'La plus haute valeur gagne.',
      '+1 point',
      'Ton adversaire est déconnecté. Le jeu est en pause.',
      'Ta carte : Forgeron, valeur 6. Carte adverse : Voyante, valeur 2.',
    ]);
  });

  test('carte tirée au hasard : dite pendant la révélation, puis plus jamais', () => {
    const revealed = reveal(
      slot,
      { card: 'BOOST' },
      { card: 'REVEAL' },
      { winner: slot, reason: 'HIGHEST_VALUE', points: 1 },
    );
    const game = sides(revealed, slot, POSED, POSED);
    const random = { ...mine, isCardRandom: true };
    const { update } = show(game, random);
    expect(messageLines()).toEqual([
      ...['Tu gagnes la manche', RANDOM, 'La plus haute valeur gagne.', '+1 point'],
      'Ta carte : Forgeron, valeur 6. Carte adverse : Voyante, valeur 2.',
    ]);

    // La vue commune de la manche suivante arrive avant la vue privée.
    const next = sides({ ...PLAYING, rounds: [won(slot, 'BOOST')] }, slot, TO_PLAY, TO_PLAY);
    update(next, random);
    expect(document.body.textContent).not.toContain('Temps écoulé');
    update(next, mine);
    expect(document.body.textContent).not.toContain('Temps écoulé');

    // Même retard à la fin de la partie.
    update(sides(FINISHED, slot, {}), random);
    expect(document.body.textContent).not.toContain('Temps écoulé');

    // L'adversaire voit la même révélation, sans ce texte.
    cleanup();
    show(game, privateView(opponentOf(slot)));
    expect(document.body.textContent).not.toContain('Temps écoulé');
  });

  test.each([
    [PLAYING, ' Si tu les épuises, tu perds.'],
    [REVEALING, ''],
  ])('hors ligne : $phase', (view, warning) => {
    const connected = sides(view, slot, { absenceSecondsLeft: 62 }, { absenceSecondsLeft: 41 });
    const { update } = show(connected, mine);
    const online = messageLines();
    const expected = [
      'Connexion perdue',
      "Nouvel essai en cours. Le plateau date d'avant la coupure.",
      `Avant la coupure, il te restait 62 s d'absence pour toute la partie.${warning}`,
    ];
    update(connected, mine, false);
    expect(messageLines()).toEqual(expected);
    expectNoCard(message().outerHTML);

    // Rien d'autre ne s'y ajoute : ces informations datent d'avant la coupure.
    const absent = sides(connected, slot, POSED, { ...POSED, isConnected: false });
    update(absent, { ...mine, isCardRandom: true }, false);
    expect(messageLines()).toEqual(expected);

    update(connected, mine);
    expect(messageLines()).toEqual(online);
  });

  type Outcome = 'gagnée' | 'perdue' | 'nulle' | 'annulée';
  test.each<[Outcome, GameResult['reason'], string, string]>([
    ['gagnée', 'SCORE', 'Tu as gagné', 'Tu as atteint les 4 points nécessaires.'],
    ['perdue', 'SCORE', 'Tu as perdu', 'Ton adversaire a atteint les 4 points nécessaires.'],
    [
      ...(['gagnée', 'NO_CARDS_LEFT', 'Tu as gagné'] as const),
      'Toutes les cartes sont jouées. Tu as le plus haut score.',
    ],
    [
      ...(['perdue', 'NO_CARDS_LEFT', 'Tu as perdu'] as const),
      'Toutes les cartes sont jouées. Ton adversaire a le plus haut score.',
    ],
    [
      ...(['gagnée', 'DISCONNECTION', 'Tu as gagné'] as const),
      "Ton adversaire a épuisé ses 75 secondes d'absence.",
    ],
    [
      ...(['perdue', 'DISCONNECTION', 'Tu as perdu'] as const),
      "Tu as épuisé tes 75 secondes d'absence.",
    ],
    ['gagnée', 'FORFEIT', 'Tu as gagné', 'Ton adversaire a quitté la partie.'],
    ['perdue', 'FORFEIT', 'Tu as perdu', 'Tu as quitté la partie.'],
    ['gagnée', 'REMOVAL', 'Tu as gagné', 'Ta carte «\u00A0Virus\u00A0» remporte toute la partie.'],
    [
      ...(['perdue', 'REMOVAL', 'Tu as perdu'] as const),
      'La carte «\u00A0Scorpion\u00A0» de ton adversaire remporte toute la partie.',
    ],
    [
      ...(['nulle', 'NO_CARDS_LEFT', 'Match nul'] as const),
      'Toutes les cartes sont jouées et vos scores sont égaux.',
    ],
    [
      ...(['annulée', 'BOTH_ABSENT', 'Partie annulée'] as const),
      'Vous avez été absents en même temps trop longtemps. Personne ne perd.',
    ],
    [
      ...(['annulée', 'EARLY_LEAVE', 'Partie annulée'] as const),
      'Un joueur est parti dès le début. Personne ne perd.',
    ],
  ])('fin : partie %s, %s', (outcome, reason, title, text) => {
    const winner = {
      gagnée: slot,
      perdue: opponentOf(slot),
      nulle: 'DRAW',
      annulée: 'NONE',
    }[outcome];
    const game = { ...FINISHED, result: { winner, reason } } as FinishedGameView;
    // Le score ne correspond pas toujours au résultat : le front ne doit croire que le serveur.
    show(sides(game, slot, { theme: 1, score: 3 }, { theme: 2, score: 2 }), mine);
    expect(messageLines()).toEqual([title, text, 'Score : 3 à 2.']);
    expect(message().getAttribute('role')).toBe('status');
    expect(slotTexts('Toi')).toHaveLength(7);
    expect(slotTexts('Ton adversaire')).toHaveLength(7);
    expect(handNames()).toEqual([]);
    expect(poseButton()).toBeNull();
  });
});

describe.each(SLOTS)('plateau, %s', (slot) => {
  const mine = privateView(slot);
  const other = opponentOf(slot);

  test('sept emplacements par ligne, avec les noms et les couleurs de chaque univers', () => {
    const rounds = [won(slot, 'BOOST'), won(other, 'BOOST'), BOTH_HIDDEN];
    const game = { ...PLAYING, rounds };
    show(sides(game, slot, { theme: 3, score: 1 }, { theme: 1, score: 2 }), mine);
    const empty = [4, 5, 6, 7].map((round) => `Manche ${round} : aucune carte`);
    expect(slotTexts('Toi')).toEqual([
      'Manche 1 : Boxe, valeur 6',
      'Manche 2 : carte face cachée',
      'Manche 3 : carte face cachée',
      ...empty,
    ]);
    expect(slotTexts('Ton adversaire')).toEqual([
      'Manche 1 : carte face cachée',
      "Manche 2 : Marchand d'armes, valeur 6",
      'Manche 3 : carte face cachée',
      ...empty,
    ]);
    expect(row('Toi').getAttribute('data-theme')).toBe('martial-arts');
    expect(row('Ton adversaire').getAttribute('data-theme')).toBe('sci-fi');
    expect(row('Toi').textContent).toContain('Score : 1');
    expect(row('Ton adversaire').textContent).toContain('Score : 2');
    // L'adversaire en haut, le joueur en bas.
    expect([...board().children]).toEqual([row('Ton adversaire'), row('Toi')]);
    expect(
      [...document.querySelectorAll('.current')].map(
        (current) => current.querySelector('.visually-hidden')?.textContent,
      ),
    ).toEqual(['Manche 4 : aucune carte', 'Manche 4 : aucune carte']);
  });

  test("rien n'apparaît avant hasPlayed, même si une carte est reçue", () => {
    show(sides(PLAYING, slot, TO_PLAY, TO_PLAY), {
      ...mine,
      playedCard: 'DOUBLE',
      opponentCard: 'CANCEL',
    });
    expect(slotText('Toi', 1)).toBe('Manche 1 : aucune carte');
    expect(slotText('Ton adversaire', 1)).toBe('Manche 1 : aucune carte');
  });

  test('une carte posée est de dos, une carte vue est visible à sa valeur de base', () => {
    const { update } = show(sides(PLAYING, slot, POSED, POSED), mine);
    expect(slotText('Toi', 1)).toBe('Manche 1 : carte face cachée');
    expect(slotText('Ton adversaire', 1)).toBe('Manche 1 : carte face cachée');

    update(sides(PLAYING, slot, POSED, TO_PLAY), { ...mine, playedCard: 'DOUBLE' });
    expect(slotText('Toi', 1)).toBe('Manche 1 : Prince, valeur 4');
    expect(slotText('Ton adversaire', 1)).toBe('Manche 1 : aucune carte');

    update(sides(PLAYING, slot, TO_PLAY, POSED), { ...mine, opponentCard: 'CANCEL' });
    expect(slotText('Toi', 1)).toBe('Manche 1 : aucune carte');
    expect(slotText('Ton adversaire', 1)).toBe('Manche 1 : Bouffon, valeur 5');
    expect(board().textContent).not.toContain('+');
  });

  test('le dos est identique quelle que soit la carte, et partout', () => {
    const htmls = CARDS.map((card) => {
      const view = { ...mine, hand: without(card) };
      show(sides(PLAYING, slot, POSED, TO_PLAY), view);
      expectNoCard(board().outerHTML);
      expectNoCard(message().outerHTML);
      const html = board().outerHTML + message().outerHTML;
      cleanup();
      return html;
    });
    expect(new Set(htmls).size).toBe(1);

    // Ma carte en attente, celle de l'adversaire et une carte recachée : le même élément.
    show(sides({ ...PLAYING, rounds: [BOTH_HIDDEN] }, slot, POSED, POSED), mine);
    const backs = [
      ...[slotHtml('Toi', 1), slotHtml('Toi', 2)],
      ...[slotHtml('Ton adversaire', 1), slotHtml('Ton adversaire', 2)],
    ].map((html) => html.replace(/Manche \d/, ''));
    expect(new Set(backs).size).toBe(1);
    expect(backs[0]).toBe(
      '<div class="card card-back"><span class="visually-hidden"> : carte face cachée</span>' +
        '<img class="card-art" alt="" src="/src/assets/cards/medieval/back.svg"></div>',
    );
  });

  test('duel mixte : dessins, dos et décor sont ceux du propriétaire de la ligne', () => {
    const themes = [{ theme: 3 }, { theme: 1 }] as const;
    const rounds = [won(slot, 'BOOST'), won(other, 'BEATER')];
    const { update } = show(
      sides({ ...PLAYING, rounds }, slot, { ...POSED, ...themes[0] }, { ...POSED, ...themes[1] }),
      mine,
    );
    const back = (id: string) => `cards/${id}/back.svg`;
    const [myBack, theirBack] = [back('martial-arts'), back('sci-fi')];
    expect(drawings(row('Toi'))).toEqual([
      ...['sceneries/martial-arts.svg', 'cards/martial-arts/BOOST.svg'],
      ...[myBack, myBack],
    ]);
    expect(drawings(row('Ton adversaire'))).toEqual([
      ...['sceneries/sci-fi.svg', theirBack, 'cards/sci-fi/BEATER.svg'],
      theirBack,
    ]);
    expect(drawings(query('.hand'))).toEqual(
      ['REMOVAL', 'REVEAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'].map(
        (card) => `cards/martial-arts/${card}.svg`,
      ),
    );

    const revealed = reveal(
      slot,
      { card: 'CANCEL' },
      { card: 'REVERSE' },
      { winner: slot, reason: 'HIGHEST_VALUE', points: 1 },
    );
    update(sides(revealed, slot, ...themes), mine);
    expect(drawings(row('Toi'))).toContain('cards/martial-arts/CANCEL.svg');
    expect(drawings(row('Ton adversaire'))).toContain('cards/sci-fi/REVERSE.svg');
  });

  test('chaque dessin est muet, et aucun texte n’est posé à même un décor', () => {
    const game = reveal(
      slot,
      { card: 'BOOST', finalValue: 8, isPowerCancelled: true },
      { card: 'CANCEL' },
      { winner: slot, reason: 'HIGHEST_VALUE', points: 1 },
    );
    show({ ...game, rounds: [won(slot, 'REVEAL')] }, mine);
    const images = [...document.querySelectorAll('img')];
    expect(images.length).toBeGreaterThan(0);
    expect(images.map((image) => image.getAttribute('alt'))).toEqual(images.map(() => ''));

    const texts = document.createTreeWalker(board(), NodeFilter.SHOW_TEXT);
    let count = 0;
    while (texts.nextNode()) {
      const parent = texts.currentNode.parentElement;
      if (parent?.closest('.visually-hidden')) continue;
      count++;
      // Fonds sombres contrôlés dans themes.test.ts. Un emplacement vide n'a pas de dessin.
      const support = '.player, .card-empty, .card-value, .card-caption';
      expect(parent?.closest(support), texts.currentNode.textContent ?? '').toBeTruthy();
    }
    expect(count).toBeGreaterThan(10);
  });

  test.each([
    [0, 0],
    [2, 2],
    [4, 4],
    [5, 4],
  ])('score %i : %i losanges pleins, muets, et le nombre écrit', (score, filled) => {
    show(sides(PLAYING, slot, { score }, { score: 1 }), mine);
    const pips = row('Toi').querySelector('.pips');
    expect(pips?.getAttribute('aria-hidden')).toBe('true');
    expect(pips?.children).toHaveLength(4);
    expect(pips?.querySelectorAll('.won')).toHaveLength(filled);
    expect(row('Ton adversaire').querySelectorAll('.pip.won')).toHaveLength(1);
    expect(row('Toi').querySelector('.score')?.textContent).toBe(`Score : ${score}`);
  });

  test('révélation : valeur avec le bonus et pouvoir annulé, sans lire la vue privée', () => {
    const game = reveal(
      slot,
      { card: 'BOOST', finalValue: 8, isPowerCancelled: true },
      { card: 'CANCEL' },
      { winner: slot, reason: 'HIGHEST_VALUE', points: 1 },
    );
    show(sides(game, slot, POSED, POSED), {
      ...mine,
      playedCard: 'REVEAL',
      opponentCard: 'REVERSE',
    });
    expect(slotText('Toi', 1)).toBe('Manche 1 : Forgeron, valeur 6 + 2 = 8, pouvoir annulé');
    expect(slotText('Ton adversaire', 1)).toBe('Manche 1 : Bouffon, valeur 5');
    expect(screen.getAllByText('Pouvoir annulé')).toHaveLength(1);
    expect(message().textContent).toContain(
      'Ta carte : Forgeron, valeur 6 + 2 = 8, pouvoir annulé. Carte adverse : Bouffon, valeur 5.',
    );
    expect(document.body.textContent).toContain('Manche 1 sur 7. Suite dans 4 s');
  });

  test.each(['perdue', 'égalité'])(
    'une carte recachée ne laisse aucune trace, hors de la main : manche %s',
    (outcome) => {
      const isTie = outcome === 'égalité';
      const opponentCard = { card: isTie ? 'BOOST' : 'BEATER' } as const;
      const { update } = show(
        reveal(slot, { card: 'BOOST' }, opponentCard, {
          winner: isTie ? 'DRAW' : other,
          reason: isTie ? 'TIE' : 'HIGHEST_VALUE',
          points: isTie ? 0 : 1,
        }),
        { ...mine, hand: without('BOOST') },
      );
      expect(document.body.textContent).toContain('Forgeron');

      const next = {
        ...PLAYING,
        rounds: [isTie ? BOTH_HIDDEN : won(other, 'BEATER')],
      };
      update(next, { ...mine, hand: without('BOOST') });
      const live = board().outerHTML + message().outerHTML;
      expect(document.body.innerHTML).not.toMatch(/Forgeron|BOOST/);
      if (isTie) expectNoCard(board().outerHTML);
      expect(slotText('Toi', 1)).toBe('Manche 1 : carte face cachée');

      // Le retour part de zéro : la moindre trace gardée jusque-là ferait une différence.
      cleanup();
      show(next, { ...mine, hand: without('BOOST') });
      expect(board().outerHTML + message().outerHTML).toBe(live);
      expect(slotText('Toi', 1)).toBe('Manche 1 : carte face cachée');
      expect(document.body.innerHTML).not.toMatch(/Forgeron|BOOST/);
    },
  );

  test.each(['gagnée', 'perdue', 'égalité'])(
    'une carte recachée redevient exactement le dos de son univers : manche %s',
    (outcome) => {
      const winner = { gagnée: slot, perdue: other, égalité: 'DRAW' as const }[outcome] ?? 'DRAW';
      const themes = [{ theme: 1 }, { theme: 3 }] as const;
      const { update } = show(
        sides(
          reveal(
            slot,
            { card: 'BOOST', finalValue: 8 },
            { card: 'BOOST', finalValue: 8 },
            { winner, reason: winner === 'DRAW' ? 'TIE' : 'HIGHEST_VALUE', points: 1 },
          ),
          slot,
          ...themes,
        ),
        mine,
      );
      const rounds = [winner === 'DRAW' ? BOTH_HIDDEN : won(winner, 'BOOST')];
      const back = (id: string) =>
        '<div class="card card-back"><span class="visually-hidden">Manche 1 : carte face cachée</span>' +
        `<img class="card-art" alt="" src="/src/assets/cards/${id}/back.svg"></div>`;
      const check = () => {
        if (winner !== slot) expect(slotHtml('Toi', 1)).toBe(back('sci-fi'));
        if (winner !== other) expect(slotHtml('Ton adversaire', 1)).toBe(back('martial-arts'));
        return board().outerHTML;
      };
      const next = sides({ ...PLAYING, rounds }, slot, ...themes);
      update(next, mine);
      const live = check();
      cleanup();
      show(next, mine);
      expect(check()).toBe(live);
    },
  );

  test.each(['Toi', 'Ton adversaire'] as const)(
    '« Pouvoir annulé » se voit sur la bonne carte, et sur elle seule : %s',
    (name) => {
      const isMine = name === 'Toi';
      const game = reveal(
        slot,
        { card: 'BOOST', isPowerCancelled: isMine },
        { card: 'BOOST', isPowerCancelled: !isMine },
        { winner: 'DRAW', reason: 'TIE', points: 0 },
      );
      show(game, mine);
      const notes = (line: typeof name) =>
        [...row(line).querySelectorAll('.card-note')].map((note) => note.textContent);
      expect(notes(name)).toEqual(['Pouvoir annulé']);
      expect(notes(isMine ? 'Ton adversaire' : 'Toi')).toEqual([]);
    },
  );

  test('le +2 privé ne change rien au plateau', () => {
    const views: [GameView, Partial<PrivateView>][] = [
      [sides(PLAYING, slot, TO_PLAY, TO_PLAY), {}],
      [sides(PLAYING, slot, TO_PLAY, POSED), { opponentCard: 'DOUBLE' }],
      [sides(PLAYING, slot, POSED, TO_PLAY), {}],
      [sides(PLAYING, slot, POSED, TO_PLAY), { playedCard: 'DOUBLE' }],
      [REVEALING, {}],
    ];
    for (const [game, fields] of views) {
      const [without2, with2] = [false, true].map((hasBoost) => {
        show(game, { ...mine, ...fields, hasBoost });
        const html = board().outerHTML;
        cleanup();
        return html;
      });
      expect(with2).toBe(without2);
    }
  });

  test('la vue publique arrive avant la vue privée : jamais de carte nommée à tort', () => {
    const { update } = show(sides(PLAYING, slot, TO_PLAY, WAITS), mine);
    // Pose vue par l'adversaire : un dos, puis la carte.
    const posed = sides(PLAYING, slot, POSED, TO_PLAY);
    update(posed, mine);
    expectNoCard(board().outerHTML);
    const seen: PrivateView = { ...mine, hand: without('DOUBLE'), playedCard: 'DOUBLE' };
    update(posed, seen);
    expect(slotText('Toi', 1)).toBe('Manche 1 : Prince, valeur 4');

    // Révélation, puis manche suivante, avec l'ancienne vue privée.
    const revealed = reveal(
      slot,
      { card: 'DOUBLE' },
      { card: 'BEATER' },
      { winner: other, reason: 'HIGHEST_VALUE', points: 1 },
    );
    update(sides(revealed, slot, POSED, POSED), seen);
    expect(slotText('Toi', 1)).toBe('Manche 1 : Prince, valeur 4');
    update({ ...PLAYING, rounds: [won(other, 'BEATER')] }, seen);
    expect(slotText('Toi', 1)).toBe('Manche 1 : carte face cachée');
    expect(slotText('Toi', 2)).toBe('Manche 2 : aucune carte');
    expect(board().outerHTML).not.toMatch(/Prince|DOUBLE/);
  });

  test("à la fin, une carte posée mais non révélée n'est pas montrée", () => {
    const game = { ...FINISHED, rounds: [won(slot, 'BOOST')] };
    show(sides(game, slot, POSED, POSED), {
      ...mine,
      playedCard: 'DOUBLE',
      opponentCard: 'CANCEL',
    });
    expect(slotTexts('Toi').slice(0, 2)).toEqual([
      'Manche 1 : Forgeron, valeur 6',
      'Manche 2 : aucune carte',
    ]);
    expect(slotText('Ton adversaire', 2)).toBe('Manche 2 : aucune carte');
    expect(document.querySelector('.current')).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/Prince|Bouffon|DOUBLE|CANCEL/);
  });
});

describe.each(SLOTS)('page entière, sans aucune trace des cartes jouées, %s', (slot) => {
  const mine = { ...privateView(slot), hand: without('BOOST', 'DOUBLE') };
  const posed = sides({ ...PLAYING, rounds: [BOTH_HIDDEN] }, slot, POSED, TO_PLAY);
  const missing = THEMES.flatMap((theme) => [cardName('BOOST', theme), cardName('DOUBLE', theme)]);

  test.each<[string, GameView, PrivateView, boolean]>([
    ['hors ligne', posed, mine, false],
    ['adversaire absent', sides(posed, slot, {}, { isConnected: false }), mine, true],
    ['carte tirée au hasard', posed, { ...mine, isCardRandom: true }, true],
  ])('%s', (_case, game, view, isOnline) => {
    // BOOST est révélée puis recachée, et DOUBLE quitte la main : l'écran les a donc connues.
    const revealed = reveal(
      slot,
      { card: 'BOOST' },
      { card: 'BOOST' },
      { winner: 'DRAW', reason: 'TIE', points: 0 },
    );
    const { update } = show(sides(revealed, slot, POSED, POSED), {
      ...mine,
      hand: without('BOOST'),
    });
    update(sides(posed, slot, TO_PLAY, TO_PLAY), { ...mine, hand: without('BOOST') });
    fireEvent.click(button('4 Prince'));
    update(game, view, isOnline);
    expect(slotTexts('Toi').slice(0, 2)).toEqual([
      'Manche 1 : carte face cachée',
      'Manche 2 : carte face cachée',
    ]);

    // Balises, attributs et textes lus à voix haute compris.
    const page = document.documentElement.cloneNode(true) as HTMLElement;
    for (const word of ['BOOST', 'DOUBLE', ...missing]) {
      expect(page.outerHTML).not.toContain(word);
    }
    const hand = page.querySelector('.hand');
    expect(hand).not.toBeNull();
    hand?.remove();
    expectNoCard(page.outerHTML);
  });
});

describe.each(SLOTS)('page entière à la fin, %s', (slot) => {
  const mine = privateView(slot);
  const other = opponentOf(slot);
  const page = () => document.documentElement.outerHTML;
  const wordsIn = (html: string) => new Set(CARD_WORDS.filter((word) => html.includes(word)));

  const REMOVAL_NAMES = ['Flèche', 'Virus', 'Scorpion', 'Capoeira'];
  const DUELS = [0, 1, 2, 3].flatMap((me) =>
    [0, 1, 2, 3].filter((opponent) => opponent !== me).map((opponent) => [me, opponent] as const),
  );

  describe.each(['gagnée', 'perdue'])('REMOVAL, partie %s', (outcome) => {
    const isMine = outcome === 'gagnée';
    const winner = isMine ? slot : other;

    test.each(DUELS)('univers %i contre %i : la carte perdante a disparu', (me, opponent) => {
      const themes = [{ theme: me }, { theme: opponent }] as const;
      const removal = { card: 'REMOVAL' } as const;
      // Avec le bonus : ni 7 ni 9 ne doivent rester.
      const beater = { card: 'BEATER', finalValue: 9 } as const;
      const revealed = reveal(slot, isMine ? removal : beater, isMine ? beater : removal, {
        winner,
        reason: 'REMOVAL',
        points: 0,
      });
      const { update } = show(sides(revealed, slot, ...themes), mine);
      // Témoin : la recherche trouve bien la carte tant qu'elle est révélée.
      expect(page()).toMatch(/Chevalier|Cyborg|Maire|Sumo/);
      expect(page()).toContain('BEATER');

      const result = { winner, reason: 'REMOVAL' } as const;
      const finished = { ...FINISHED, rounds: [won(winner, 'REMOVAL')], result } as GameView;
      const end = sides(finished, slot, ...themes);
      update(end, mine);
      const name = REMOVAL_NAMES[isMine ? me : opponent];
      expect(messageLines()[1]).toBe(
        isMine
          ? `Ta carte «\u00A0${name}\u00A0» remporte toute la partie.`
          : `La carte «\u00A0${name}\u00A0» de ton adversaire remporte toute la partie.`,
      );
      expect(page()).not.toMatch(/Chevalier|Cyborg|Maire|Sumo|BEATER/i);
      expect(wordsIn(page())).toEqual(new Set(['REMOVAL', name]));
      expect(slotText(isMine ? 'Ton adversaire' : 'Toi', 1)).toBe('Manche 1 : carte face cachée');

      // Les emplacements vides portent le numéro de leur manche, jusqu'à 7.
      const copy = document.documentElement.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.card-empty').forEach((empty) => empty.remove());
      expect(copy.outerHTML).not.toMatch(/[79]/);

      // Un retour en jeu montre la même page.
      const live = document.body.innerHTML;
      cleanup();
      show(end, mine);
      expect(document.body.innerHTML).toBe(live);
    });
  });

  test.each<GameResult>([
    ...(['REMOVAL', 'SCORE', 'NO_CARDS_LEFT', 'DISCONNECTION', 'FORFEIT'] as const).flatMap(
      (reason) => SLOTS.map((winner) => ({ winner, reason })),
    ),
    { winner: 'DRAW', reason: 'NO_CARDS_LEFT' },
    { winner: 'NONE', reason: 'BOTH_ABSENT' },
    { winner: 'NONE', reason: 'EARLY_LEAVE' },
  ])('$winner, $reason : seules les cartes gagnantes se lisent', (result) => {
    const themes = [{ theme: 0 }, { theme: 3 }] as const;
    // La dernière manche oppose deux cartes qui seront toutes deux recachées.
    const revealed = reveal(
      slot,
      { card: 'DOUBLE' },
      { card: 'DOUBLE' },
      { winner: 'DRAW', reason: 'TIE', points: 0 },
    );
    const rounds = [won(slot, 'BOOST'), won(other, 'CANCEL')];
    const { update } = show(sides({ ...revealed, rounds }, slot, ...themes), mine);
    expect(page()).toContain('Prince');
    expect(page()).toContain("Tir à l'arc");

    const end = { ...FINISHED, rounds: [...rounds, BOTH_HIDDEN], result } as GameView;
    update(sides(end, slot, ...themes), mine);
    const visible = ['BOOST', 'Forgeron', 'CANCEL', 'Lutte'];
    // Le message nomme la carte qui a gagné la partie, et elle seule.
    if (result.reason === 'REMOVAL') visible.push(result.winner === slot ? 'Flèche' : 'Capoeira');
    expect(wordsIn(page())).toEqual(new Set(visible));
  });
});

describe.each(SLOTS)('main, %s', (slot) => {
  const mine = privateView(slot);
  const toPlay = sides(PLAYING, slot, TO_PLAY, TO_PLAY);
  const posed = sides(PLAYING, slot, POSED, TO_PLAY);

  test('montre les cartes reçues, avec leur nom dans son univers', () => {
    show(sides(PLAYING, slot, { theme: 2 }, { theme: 3 }), { ...mine, hand: without('DOUBLE') });
    expect(handNames()).toEqual([
      ...['1 Scorpion', '2 Savant fou', '3 Hors-la-loi'],
      ...['5 Tenancier', '6 Banquier', '7 Maire'],
    ]);
    fireEvent.click(button('1 Scorpion'));
    expect(document.body.textContent).toContain(
      'Scorpion : Gagne toute la partie si ton adversaire joue «\u00A0Sumo\u00A0».',
    );
  });

  test('choisir, puis poser : une seule demande, sélection et texte effacés', () => {
    const { onPlay } = show(toPlay, mine);
    expect(poseButton()).toBeNull();
    fireEvent.click(button('4 Prince'));
    fireEvent.click(button('4 Prince'));
    expect(pressed()).toEqual(['4 Prince']);
    fireEvent.click(button('6 Forgeron'));
    expect(pressed()).toEqual(['6 Forgeron']);

    const pose = button('Poser cette carte');
    fireEvent.click(pose);
    fireEvent.click(pose);
    expect(onPlay).toHaveBeenCalledExactlyOnceWith('BOOST');
    expect(pressed()).toEqual([]);
    expect(screen.queryByText(/Ajoute 2/)).toBeNull();
    expect(screen.getByText('Envoi de ta carte…')).toBeTruthy();
    // Rien sur le plateau avant la réponse du serveur.
    expect(slotText('Toi', 1)).toBe('Manche 1 : aucune carte');

    // Une autre carte se lit, mais ne se pose pas.
    fireEvent.click(button('7 Chevalier'));
    expect(poseButton()).toBeNull();
  });

  test('après la pose, une carte se lit et reste choisie à la manche suivante', () => {
    const { update, onPlay } = show(toPlay, mine);
    fireEvent.click(button('6 Forgeron'));
    fireEvent.click(button('Poser cette carte'));
    const rest = { ...mine, hand: without('BOOST') };
    update(posed, rest);
    expect(handNames()).not.toContain('6 Forgeron');
    expect(screen.queryByText('Envoi de ta carte…')).toBeNull();
    fireEvent.click(button('7 Chevalier'));
    expect(screen.getByText(/Aucun pouvoir/)).toBeTruthy();
    expect(poseButton()).toBeNull();

    update(sides({ ...REVEALING, rounds: [] }, slot, POSED, POSED), rest);
    expect(poseButton()).toBeNull();
    update({ ...toPlay, rounds: [BOTH_HIDDEN] }, rest);
    expect(pressed()).toEqual(['7 Chevalier']);
    fireEvent.click(button('Poser cette carte'));
    expect(onPlay.mock.calls).toEqual([['BOOST'], ['BEATER']]);
  });

  test('un tirage au hasard efface la sélection, sans dire quelle carte est partie', () => {
    const { update, onPlay } = show(toPlay, mine);
    fireEvent.click(button('7 Chevalier'));
    update(sides({ ...REVEALING, rounds: [] }, slot, POSED, POSED), mine);
    expect(pressed()).toEqual([]);
    update({ ...toPlay, rounds: [BOTH_HIDDEN] }, mine);
    expect(pressed()).toEqual([]);
    expect(poseButton()).toBeNull();
    expect(onPlay).not.toHaveBeenCalled();
  });

  test('une carte absente de la main ne reste jamais choisie', () => {
    const { update } = show(toPlay, mine);
    fireEvent.click(button('7 Chevalier'));
    update(toPlay, { ...mine, hand: without('BEATER') });
    expect(pressed()).toEqual([]);
    expect(poseButton()).toBeNull();
    expect(screen.queryByText(/Aucun pouvoir/)).toBeNull();
  });

  test('une coupure après l’envoi débloque la pose, avec un nouveau choix', () => {
    const { update, onPlay } = show(toPlay, mine);
    fireEvent.click(button('6 Forgeron'));
    fireEvent.click(button('Poser cette carte'));
    update(toPlay, mine, false);
    expect(screen.queryByText('Envoi de ta carte…')).toBeNull();
    expect(pressed()).toEqual([]);

    // Hors ligne : on choisit, mais on ne pose pas.
    fireEvent.click(button('4 Prince'));
    expect(button('Poser cette carte').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Tu pourras poser ta carte une fois reconnecté.')).toBeTruthy();
    fireEvent.click(button('Poser cette carte'));
    expect(onPlay).toHaveBeenCalledOnce();

    update(toPlay, mine);
    fireEvent.click(button('Poser cette carte'));
    expect(onPlay.mock.calls).toEqual([['BOOST'], ['DOUBLE']]);
  });

  test('après une Voyante, la pose attend la carte adverse', () => {
    const { update } = show(sides(PLAYING, slot, WAITS, TO_PLAY), mine);
    fireEvent.click(button('4 Prince'));
    expect(poseButton()).toBeNull();
    update(sides(PLAYING, slot, TO_PLAY, POSED), { ...mine, opponentCard: 'BEATER' });
    expect(poseButton()).not.toBeNull();
  });

  test('le +2 ne se voit que pendant le choix', () => {
    const { update } = show(toPlay, mine);
    const boost = () => screen.queryByText('+2');
    expect(boost()).toBeNull();
    update(toPlay, { ...mine, hasBoost: true });
    expect(boost()?.parentElement?.textContent).toBe('+2 sur ta prochaine carte');
    // La vue privée a pris du retard sur la vue publique.
    update(posed, { ...mine, hasBoost: true });
    expect(boost()).toBeNull();
  });

  test('le tirage au hasard est annoncé tant que c’est à lui de jouer', () => {
    const { update } = show(toPlay, mine);
    const text = 'À zéro, une carte est jouée au hasard.';
    expect(screen.getByText(text)).toBeTruthy();
    update(toPlay, mine, false);
    expect(screen.queryByText(text)).toBeNull();
    update(toPlay, mine);
    expect(screen.getByText(text)).toBeTruthy();
    update(posed, mine);
    expect(screen.queryByText(text)).toBeNull();
  });

  test('le focus va sur le message quand le bouton de pose disparaît', () => {
    show(toPlay, mine);
    fireEvent.click(button('6 Forgeron'));
    button('Poser cette carte').focus();
    fireEvent.click(button('Poser cette carte'));
    expect(document.activeElement).toBe(message());
  });

  test('le focus va sur le message quand la carte qui l’avait est tirée au hasard', () => {
    const { update } = show(toPlay, mine);
    button('6 Forgeron').focus();
    update(posed, { ...mine, hand: without('BOOST') });
    expect(document.activeElement).toBe(message());
  });

  test('sinon, le focus ne bouge pas', () => {
    const { update } = show(toPlay, mine);
    button('7 Chevalier').focus();
    update(posed, { ...mine, hand: without('BOOST') });
    expect(document.activeElement).toBe(button('7 Chevalier'));

    // Le joueur a quitté cette carte avant qu'elle disparaisse.
    button('7 Chevalier').blur();
    update(posed, { ...mine, hand: without('BOOST', 'BEATER') });
    expect(document.activeElement).toBe(document.body);
  });
});

describe('chargement des dessins', () => {
  const requested: string[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    requested.length = 0;
  });

  /** Adresses demandées au début de la partie, avant l'affichage de la main. */
  function loadedBy(game: GameView, mine: PrivateView): string[] {
    requested.length = 0;
    vi.stubGlobal(
      'Image',
      class {
        set src(url: string) {
          expect(document.querySelector('.game')).toBeNull();
          requested.push(url);
        }
      },
    );
    show(game, mine);
    cleanup();
    return [...requested];
  }

  test('même liste et même ordre, quelles que soient les cartes et la place', () => {
    const hands = [CARDS, [], without('BOOST'), ['BEATER', 'REMOVAL']] as Card[][];
    const lists = SLOTS.flatMap((slot) => {
      const base = privateView(slot);
      // Une même partie, vue par chaque place : l'univers suit PLAYER_1 et PLAYER_2.
      const at = (view: GameView) => withPlayers(view, { theme: 2 }, { theme: 1 });
      const posed = at(sides(PLAYING, slot, TO_PLAY, POSED));
      const seen = at(sides(PLAYING, slot, POSED, TO_PLAY));
      return [
        ...hands.map((hand) => loadedBy(at(PLAYING), { ...base, hand: [...hand] })),
        ...CARDS.map((opponentCard) => loadedBy(posed, { ...base, opponentCard })),
        ...CARDS.map((playedCard) => loadedBy(seen, { ...base, playedCard })),
        loadedBy(at(PLAYING), { ...base, hasBoost: true }),
        // Retours en jeu.
        loadedBy(at({ ...PLAYING, rounds: [won(slot, 'BOOST'), BOTH_HIDDEN] }), base),
        loadedBy(at(REVEALING), base),
      ];
    });
    expect(lists[0]).toHaveLength(18);
    expect(new Set(lists[0]).size).toBe(18);
    for (const list of lists) expect(list).toEqual(lists[0]);
  });

  test('une seule fois par partie, même quand elle avance', () => {
    vi.stubGlobal(
      'Image',
      class {
        set src(url: string) {
          requested.push(url);
        }
      },
    );
    const { update } = show(PLAYING, privateView());
    expect(requested).toHaveLength(9);
    update({ ...PLAYING, secondsLeft: 31 }, privateView());
    update(REVEALING, privateView());
    update(FINISHED, privateView());
    expect(requested).toHaveLength(9);
  });

  test('les dessins chargés restent en mémoire tant que la partie est affichée', async () => {
    const images: WeakRef<object>[] = [];
    class TrackedImage {
      src = '';
      constructor() {
        images.push(new WeakRef(this));
      }
    }
    vi.stubGlobal('Image', TrackedImage);
    const { update } = show(PLAYING, privateView());
    update(REVEALING, privateView());
    // Témoin : une image que personne ne garde doit disparaître, sinon ce test ne prouverait rien.
    new Image();
    await collectGarbage();
    expect(images.map((image) => image.deref() !== undefined)).toEqual([
      ...Array<boolean>(9).fill(true),
      false,
    ]);
  });
});

describe('minuteur', () => {
  const at = (secondsLeft: number): GameView => ({
    ...PLAYING,
    secondsLeft,
    rounds: [BOTH_HIDDEN, BOTH_HIDDEN],
  });
  const warning = () => screen.queryByText('Le temps est presque écoulé.');

  test('passe en rouge à 10 secondes, avec une seule annonce', () => {
    const { update } = show(at(32), privateView());
    const timer = screen.getByText('Manche 3 sur 7, 32 s');
    expect(timer.closest('[role], [aria-live]')).toBeNull();
    update(at(11), privateView());
    expect(timer.className).toBe('timer');
    expect(warning()).toBeNull();

    update(at(10), privateView());
    expect(timer.className).toBe('timer urgent');
    const announced = warning();
    expect(announced?.getAttribute('role')).toBe('status');
    // Le texte annoncé ne change plus : il n'est lu qu'une fois.
    const observer = new MutationObserver(() => undefined);
    observer.observe(announced as Element, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    observer.observe(message(), { childList: true, characterData: true, subtree: true });
    update(at(9), privateView());
    expect(timer.textContent).toBe('Manche 3 sur 7, 9 s');
    expect(observer.takeRecords()).toEqual([]);

    // Après une Voyante, le minuteur repart.
    update(at(45), privateView());
    expect(warning()).toBeNull();
  });

  describe.each(SLOTS)('en pause ou hors ligne, %s', (slot) => {
    const mine = privateView(slot);
    const timer = () => query('.timer');
    const rounds = [BOTH_HIDDEN, BOTH_HIDDEN];
    const absent = (view: GameView, absenceSecondsLeft: number) =>
      sides({ ...view, rounds, secondsLeft: 3 }, slot, TO_PLAY, {
        isConnected: false,
        absenceSecondsLeft,
      });
    const expectCalm = () => {
      expect(timer().className).toBe('timer');
      expect(timer().closest('[role], [aria-live]')).toBeNull();
      expect(warning()).toBeNull();
      expectNoCard(timer().outerHTML);
    };

    test.each([PLAYING, REVEALING])(
      "le temps d'absence de l'adversaire défile sans être annoncé : $phase",
      (view) => {
        const { update } = show(absent(view, 62), mine);
        const text = (seconds: number) =>
          `Manche 3 sur 7, en pause. Ton adversaire a ${seconds} s pour revenir.`;
        expect(timer().textContent).toBe(text(62));
        expectCalm();

        const observer = new MutationObserver(() => undefined);
        for (const status of document.querySelectorAll('[role="status"]')) {
          observer.observe(status, { childList: true, characterData: true, subtree: true });
        }
        update(absent(view, 1), mine);
        expect(timer().textContent).toBe(text(1));
        expect(observer.takeRecords()).toEqual([]);
        expectCalm();
      },
    );

    test.each([PLAYING, REVEALING])('hors ligne, aucun décompte : $phase', (view) => {
      const { update } = show(absent(view, 62), mine, false);
      expect(timer().textContent).toBe('Manche 3 sur 7');
      expectCalm();
      update({ ...view, rounds, secondsLeft: 3 }, mine, false);
      expect(timer().textContent).toBe('Manche 3 sur 7');
      expectCalm();
    });

    test('le minuteur normal reprend au retour', () => {
      const { update } = show(at(9), mine, false);
      expectCalm();
      update(at(9), mine);
      expect(timer().textContent).toBe('Manche 3 sur 7, 9 s');
      expect(timer().className).toBe('timer urgent');
      expect(warning()).not.toBeNull();
    });
  });

  test("n'est ni rouge ni annoncé pendant la révélation, et disparaît à la fin", () => {
    const { update } = show(REVEALING, privateView());
    expect(screen.getByText('Manche 2 sur 7. Suite dans 4 s').className).toBe('timer');
    expect(warning()).toBeNull();
    update(FINISHED, privateView());
    expect(screen.queryByText(/^Manche \d sur 7/)).toBeNull();
  });
});
