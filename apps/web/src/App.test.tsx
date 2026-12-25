// @vitest-environment jsdom
import type { GameView, PlayerSlot } from '@slayers-remains/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { App } from './App';
import type { CloseReason, ConnectFailure } from './game/game-connector';
import { createGameSession, type GameSession } from './game/game-session';
import { readNickname, saveNickname } from './game/nickname-storage';
import { createSeatStorage } from './game/seat-storage';
import {
  FakeConnector,
  FINISHED,
  PLAYING,
  REVEALING,
  WAITING,
  watchConsole,
  withPlayers,
} from './game/test-helpers';

// Il interroge le serveur, absent pendant les tests.
vi.mock('./StatusPanel', () => ({ StatusPanel: () => null }));

const CODE = 'K7M2QX';
const NICKNAME = 'Léo';
const THEME = 1;
const SAVED = { code: CODE, seatKey: 'a'.repeat(32), nickname: 'Zoé_1', theme: 2 };
const storage = createSeatStorage();
let connector: FakeConnector;
let session: GameSession;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  // jsdom ne connaît pas encore les fenêtres modales.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  connector = new FakeConnector();
  session = createGameSession(connector, storage);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Accueil d'un joueur qui n'a encore jamais choisi de pseudo. */
const showEmpty = () => render(<App session={session} />);
/** Accueil dont le pseudo est déjà rempli. */
function show() {
  saveNickname(NICKNAME);
  return showEmpty();
}
const heading = () => screen.getByRole('heading', { level: 1 });
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: "Code d'invitation" });
const nicknameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Pseudo' });
const dialog = () => screen.queryByRole('dialog');

/** Question et boutons exacts de la fenêtre ouverte. */
function expectDialog(question: string, accept: string): void {
  expect(screen.getByRole('dialog', { name: question })).toBeTruthy();
  expect(dialog()?.querySelector('p')?.textContent).toBe(question);
  const buttons = [...(dialog()?.querySelectorAll('button') ?? [])];
  expect(buttons.map((element) => element.textContent)).toEqual([accept, 'Rester']);
}

const fail = (failure: ConnectFailure) => act(() => connector.last.fail(failure));
const close = (reason: CloseReason) => act(() => connector.last.close(reason));
const receive = (game: GameView) => act(() => connector.last.events.onGame(game));

function submitCode(text: string): void {
  fireEvent.change(field(), { target: { value: text } });
  const { form } = field();
  if (!form) throw new Error('Le champ doit être dans un formulaire');
  fireEvent.submit(form);
}

/** Affiche le salon tel que le voit ce joueur. */
async function enter(game: GameView = WAITING, slot: PlayerSlot = 'PLAYER_1'): Promise<void> {
  show();
  act(() =>
    slot === 'PLAYER_1' ? session.create(NICKNAME, THEME) : session.join(CODE, NICKNAME, THEME),
  );
  await act(() => connector.last.enter(game, slot));
}

describe('accueil', () => {
  test('propose de créer et de rejoindre, sans reprise', () => {
    show();
    expect(heading().textContent).toBe('Slayers Remains');
    expect(document.title).toBe('Slayers Remains');
    expect(screen.getAllByRole('button').map((element) => element.textContent)).toEqual([
      'Créer une partie',
      'Rejoindre',
    ]);
    expect(screen.getByText('6 caractères, donnés par ton adversaire.').id).toBe(
      field().getAttribute('aria-describedby'),
    );
    expect(field().hasAttribute('maxlength')).toBe(false);
    expect(field().getAttribute('autocapitalize')).toBe('characters');
    expect(field().getAttribute('autocomplete')).toBe('off');
    expect(field().getAttribute('spellcheck')).toBe('false');
    expect(field().getAttribute('enterkeyhint')).toBe('go');
    // Le focus ne bouge pas au premier affichage.
    expect(document.activeElement).toBe(document.body);
  });

  test('propose la reprise et prévient de ce que coûte une autre partie', () => {
    storage.saveBrowser(SAVED);
    session = createGameSession(connector, storage);
    show();
    expect(screen.getByText('Tu as peut-être une partie en cours.')).toBeTruthy();
    expect(
      screen.getByText(
        "Si elle est ouverte dans un autre onglet, elle y sera fermée. Créer ou rejoindre une autre partie abandonne celle-ci : tu la perdras si tu n'y reviens pas à temps.",
      ),
    ).toBeTruthy();
    click('Reprendre la partie');
    expect(connector.last).toMatchObject(SAVED);
    expect(heading().textContent).toBe('Retour dans ta partie…');
  });

  test('le formulaire envoie le code nettoyé', () => {
    show();
    // Un bouton « submit » dans le formulaire : la touche Entrée l'utilise aussi.
    expect(button('Rejoindre').getAttribute('type')).toBe('submit');
    fireEvent.change(field(), { target: { value: ' k7m-2qx ' } });
    expect(field().value).toBe(' k7m-2qx ');
    click('Rejoindre');
    expect(connector.last.code).toBe(CODE);
    expect(heading().textContent).toBe('Connexion à la partie…');
  });

  test.each([
    ['', "Saisis le code d'invitation."],
    ['K7M', 'Le code contient 6 caractères.'],
    ['K7M2Q0', 'Le code ne contient jamais I, L, O, 0 ni 1. Vérifie-le.'],
    ['K7M2Q/', 'Le code ne contient que des lettres et des chiffres.'],
  ])('le code %j est refusé sans être envoyé', (text, message) => {
    show();
    submitCode(text);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(field().getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe(text);
    expect(connector.attempts).toHaveLength(0);
  });

  test.each<[ConnectFailure, boolean, string]>([
    [
      'NOT_FOUND',
      false,
      'Aucune partie ne correspond à ce code. Vérifie-le ou demandes-en un nouveau.',
    ],
    ['REFUSED', false, 'Cette partie est déjà complète.'],
    [
      'REFUSED',
      true,
      "Cette partie est déjà complète. Si c'est la tienne, utilise « Reprendre la partie ».",
    ],
  ])('en rejoignant, %s (partie enregistrée : %s)', async (failure, isSaved, message) => {
    if (isSaved) storage.saveBrowser(SAVED);
    show();
    submitCode('k7m-2qx');
    await fail(failure);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(field().getAttribute('aria-describedby')?.split(' ')).toContain(alert.id);
    expect(field().value).toBe('k7m-2qx');
    expect(document.activeElement).toBe(heading());
  });

  test('création impossible', async () => {
    show();
    click('Créer une partie');
    expect(heading().textContent).toBe('Création de la partie…');
    await fail('UNREACHABLE');
    expect(screen.getByRole('alert').textContent).toBe(
      'Le serveur ne répond pas. Vérifie ta connexion, puis réessaie.',
    );
    expect(field().getAttribute('aria-invalid')).toBe('false');
  });

  test('navigateur trop ancien', () => {
    vi.stubGlobal('crypto', undefined);
    show();
    click('Créer une partie');
    expect(screen.getByRole('alert').textContent).toBe(
      'Ce navigateur ne permet pas de jouer. Mets-le à jour ou essaie avec un autre.',
    );
  });

  test.each<[CloseReason, string]>([
    ['ROOM_CLOSED', "Le créateur n'est pas revenu. La partie est fermée."],
    ['REPLACED', 'Ta partie est maintenant ouverte dans un autre onglet.'],
    ['LEFT', 'Cette partie est terminée ou a expiré.'],
  ])('retour après %s', async (reason, message) => {
    await enter();
    close(reason);
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(document.activeElement).toBe(heading());
  });

  test.each<[ConnectFailure, string]>([
    ['NOT_FOUND', 'Cette partie est terminée ou a expiré.'],
    ['REFUSED', "Ta place a été prise par quelqu'un d'autre."],
  ])('reprise refusée : %s', async (failure, message) => {
    storage.saveTab(SAVED);
    session.resumeTab();
    show();
    await fail(failure);
    expect(screen.getByRole('alert').textContent).toBe(message);
  });
});

describe('pseudo', () => {
  const type = (text: string) => fireEvent.change(nicknameField(), { target: { value: text } });
  const describedBy = (input: HTMLElement) => input.getAttribute('aria-describedby')?.split(' ');

  test('le champ vient avant les deux actions et explique le format', () => {
    showEmpty();
    expect(nicknameField().value).toBe('');
    expect(
      screen.getByText('De 2 à 24 caractères : lettres, chiffres et _. Ton adversaire le verra.')
        .id,
    ).toBe(nicknameField().getAttribute('aria-describedby'));
    expect(nicknameField().getAttribute('aria-required')).toBe('true');
    expect(nicknameField().getAttribute('aria-invalid')).toBe('false');
    expect(nicknameField().hasAttribute('maxlength')).toBe(false);
    const following = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(nicknameField().compareDocumentPosition(button('Créer une partie'))).toBe(following);
    // Hors de tout formulaire : la touche Entrée ne lance rien.
    expect(nicknameField().form).toBeNull();
  });

  test.each([
    ['', 'Choisis un pseudo pour jouer.'],
    ['   ', 'Choisis un pseudo pour jouer.'],
    ['Léo Max', 'Utilise seulement des lettres, des chiffres et _, sans espace.'],
    ['Léo-Max', 'Utilise seulement des lettres, des chiffres et _, sans espace.'],
    ['_', 'Ton pseudo doit contenir au moins une lettre ou un chiffre.'],
    ['__', 'Ton pseudo doit contenir au moins une lettre ou un chiffre.'],
    ['L', 'Ton pseudo doit faire entre 2 et 24 caractères.'],
    ['W'.repeat(25), 'Ton pseudo doit faire entre 2 et 24 caractères.'],
  ])('%j est refusé sans être envoyé, en créant comme en rejoignant', (text, message) => {
    showEmpty();
    fireEvent.change(field(), { target: { value: CODE } });
    type(text);
    for (const action of ['Créer une partie', 'Rejoindre']) {
      nicknameField().blur();
      click(action);
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toBe(message);
      expect(describedBy(nicknameField())).toContain(alert.id);
      expect(nicknameField().getAttribute('aria-invalid')).toBe('true');
      expect(field().getAttribute('aria-invalid')).toBe('false');
      expect(document.activeElement).toBe(nicknameField());
      expect(nicknameField().value).toBe(text);
    }
    expect(connector.attempts).toHaveLength(0);
    expect(readNickname()).toBe('');
  });

  test('pseudo et code invalides : deux erreurs, curseur sur la première', () => {
    showEmpty();
    submitCode('K7M');
    const alerts = screen.getAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      'Choisis un pseudo pour jouer.',
      'Le code contient 6 caractères.',
    ]);
    expect(describedBy(nicknameField())).toContain(alerts[0]?.id);
    expect(describedBy(field())).toContain(alerts[1]?.id);
    expect(document.activeElement).toBe(nicknameField());

    // Créer ne se plaint que du pseudo.
    click('Créer une partie');
    expect(screen.getByRole('alert').textContent).toBe('Choisis un pseudo pour jouer.');
    expect(connector.attempts).toHaveLength(0);
  });

  test("l'erreur du serveur sur l'ancien code disparaît au contrôle suivant", async () => {
    show();
    submitCode(CODE);
    await fail('NOT_FOUND');
    type('');
    submitCode('ABCDEF');
    expect(screen.getByRole('alert').textContent).toBe('Choisis un pseudo pour jouer.');
  });

  test('créer envoie et retient le pseudo nettoyé, sans toucher au champ', async () => {
    showEmpty();
    // « é » en deux codes, comme sur certains appareils.
    const typed = ' Le\u0301o ';
    type(typed);
    click('Créer une partie');
    expect(connector.last).toMatchObject({ code: null, nickname: 'L\u00E9o' });
    expect(readNickname()).toBe('L\u00E9o');
    await fail('UNREACHABLE');
    expect(nicknameField().value).toBe(typed);
  });

  test('rejoindre envoie le pseudo, qui reste après un refus', async () => {
    showEmpty();
    type('Max_2');
    submitCode(CODE);
    expect(connector.last).toMatchObject({ code: CODE, nickname: 'Max_2' });
    await fail('REFUSED');
    expect(nicknameField().value).toBe('Max_2');
    expect(nicknameField().getAttribute('aria-invalid')).toBe('false');
  });

  test('rejoindre retient le pseudo', () => {
    showEmpty();
    type('Max_2');
    fireEvent.change(field(), { target: { value: CODE } });
    click('Rejoindre');
    expect(connector.attempts).toHaveLength(1);
    expect(readNickname()).toBe('Max_2');
  });

  test("un code invalide n'enregistre pas le pseudo : aucune demande n'est partie", () => {
    showEmpty();
    type('Max_2');
    fireEvent.change(field(), { target: { value: 'K7M' } });
    click('Rejoindre');
    expect(connector.attempts).toHaveLength(0);
    expect(readNickname()).toBe('');
  });

  test('la touche Entrée dans le pseudo ne lance aucune connexion', () => {
    showEmpty();
    type('Max_2');
    fireEvent.change(field(), { target: { value: CODE } });
    const enter = { key: 'Enter', code: 'Enter', keyCode: 13, charCode: 13 };
    fireEvent.keyDown(nicknameField(), enter);
    fireEvent.keyPress(nicknameField(), enter);
    fireEvent.keyUp(nicknameField(), enter);
    expect(connector.attempts).toHaveLength(0);
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('le champ est prérempli, et une valeur abîmée est ignorée', () => {
    show();
    expect(nicknameField().value).toBe(NICKNAME);
    cleanup();
    localStorage.setItem('slayers-remains:nickname', '<b>Léo</b>');
    showEmpty();
    expect(nicknameField().value).toBe('');
  });

  test('stockage bloqué : on peut jouer, et le champ garde son texte', async () => {
    const forbid = () => {
      throw new DOMException('Accès refusé', 'SecurityError');
    };
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(forbid);
    showEmpty();
    type('Max');
    click('Créer une partie');
    expect(connector.last.nickname).toBe('Max');
    await fail('UNREACHABLE');
    expect(nicknameField().value).toBe('Max');
  });

  test.each(['', 'pas valide !'])('reprendre ignore le champ, ici %j', (text) => {
    storage.saveBrowser(SAVED);
    session = createGameSession(connector, storage);
    showEmpty();
    type(text);
    click('Reprendre la partie');
    expect(connector.last).toMatchObject(SAVED);
  });

  test("seul le code s'affiche en majuscules", () => {
    const style = document.createElement('style');
    // Vitest vide les fichiers CSS importés.
    style.textContent = readFileSync('src/index.css', 'utf8');
    document.head.append(style);
    try {
      showEmpty();
      expect(getComputedStyle(field()).textTransform).toBe('uppercase');
      expect(getComputedStyle(nicknameField()).textTransform).not.toBe('uppercase');
    } finally {
      style.remove();
    }
  });
});

describe('univers', () => {
  const choice = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });
  const shownTheme = () => document.querySelector('[data-theme]')?.getAttribute('data-theme');
  const images = () =>
    [...document.querySelectorAll('img')].map((image) => [image.getAttribute('src'), image.alt]);
  /** Adresse complète : un dessin ne vient jamais d'un autre site. */
  const portal = (name: string) => [`/src/assets/portals/${name}.svg`, ''];

  test('quatre choix, le médiéval par défaut', () => {
    showEmpty();
    expect(screen.getByRole('group', { name: 'Ton univers' }).tagName).toBe('FIELDSET');
    const choices = screen.getAllByRole<HTMLInputElement>('radio');
    expect(choices.map((input) => input.labels?.[0]?.textContent)).toEqual([
      'Médiéval',
      'Sci-fi',
      'Western',
      'Arts martiaux',
    ]);
    // Un même nom : les flèches du clavier passent de l'un à l'autre.
    expect(new Set(choices.map((input) => input.name))).toEqual(new Set(['theme']));
    expect(choice('Médiéval').checked).toBe(true);
    expect(shownTheme()).toBe('medieval');
    expect(images()).toEqual([
      portal('medieval'),
      portal('sci-fi'),
      portal('western'),
      portal('martial-arts'),
    ]);
  });

  test("changer d'univers garde les textes tapés et n'envoie rien", () => {
    showEmpty();
    fireEvent.change(nicknameField(), { target: { value: 'Zoé 1' } });
    fireEvent.change(field(), { target: { value: 'k7m' } });
    fireEvent.click(choice('Western'));
    expect(shownTheme()).toBe('western');
    expect(choice('Western').checked).toBe(true);
    expect(choice('Médiéval').checked).toBe(false);
    expect(screen.getByText("La grand-rue d'une ville du Far West.")).toBeTruthy();
    expect(nicknameField().value).toBe('Zoé 1');
    expect(field().value).toBe('k7m');
    expect(connector.attempts).toHaveLength(0);

    cleanup();
    showEmpty();
    expect(shownTheme()).toBe('western');
  });

  test('le focus reste sur le choix, pour continuer aux flèches', () => {
    show();
    const western = choice('Western');
    western.focus();
    fireEvent.click(western);
    expect(shownTheme()).toBe('western');
    expect(document.activeElement).toBe(western);
  });

  describe('ni mot interdit ni nom de carte', () => {
    const FORBIDDEN = [
      ...['faille', 'multivers', 'duel rapide', 'parties ouvertes', 'les cartes'],
      ...['flèche', 'voyante', 'gobelin', 'prince', 'bouffon', 'forgeron', 'chevalier'],
      ...['virus', 'extraterrestre', 'hologramme', 'pilote', 'hackeuse', "marchand d'armes"],
      ...['cyborg', 'scorpion', 'savant fou', 'hors-la-loi', 'shérif', 'tenancier', 'banquier'],
      ...['maire', 'capoeira', 'kendo', 'karaté', "tir à l'arc", 'lutte', 'boxe', 'sumo'],
    ];
    // Mots entiers, au singulier ou au pluriel : « maire » ne doit pas viser « sommaire ».
    const pattern = new RegExp(`(?<!\\p{L})(${FORBIDDEN.join('|')})s?(?!\\p{L})`, 'giu');
    /** Le HTML contient aussi les adresses des dessins et les textes lus à voix haute. */
    const found = () =>
      `${document.title} ${document.body.innerHTML}`.replaceAll('’', "'").match(pattern);

    test('la recherche reconnaît un mot entier', () => {
      document.body.innerHTML = '<p>Le sommaire</p>';
      expect(found()).toBeNull();
      document.body.innerHTML = '<p>Des Chevaliers</p><img src="/faille-1.svg">';
      expect(found()).toEqual(['Chevaliers', 'faille']);
      document.body.innerHTML = '';
    });

    test.each(['Médiéval', 'Sci-fi', 'Western', 'Arts martiaux'])('accueil, %s', (name) => {
      storage.saveBrowser(SAVED); // Affiche aussi « Reprendre la partie ».
      session = createGameSession(connector, storage);
      show();
      fireEvent.click(choice(name));
      expect(choice(name).checked).toBe(true);
      expect(found()).toBeNull();
    });

    test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])('attente, %s', async (slot) => {
      await enter(WAITING, slot);
      expect(document.querySelector('.waiting')).toBeTruthy();
      expect(found()).toBeNull();
    });
  });

  test.each([
    ['Médiéval', 'medieval', 0],
    ['Sci-fi', 'sci-fi', 1],
    ['Western', 'western', 2],
    ['Arts martiaux', 'martial-arts', 3],
  ])("de l'univers %s, seul le numéro est envoyé", (name, id, number) => {
    for (const action of ['Créer une partie', 'Rejoindre']) {
      show();
      fireEvent.click(choice(name));
      fireEvent.change(field(), { target: { value: CODE } });
      click(action);
      expect(connector.last.theme).toBe(number);
      expect(JSON.stringify(connector.last)).not.toMatch(new RegExp(`${id}|${name}`, 'i'));
      expect(shownTheme()).toBe(id);
      click('Annuler');
      cleanup();
    }
    expect(connector.attempts).toHaveLength(2);
  });

  test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])(
    "dans une partie, l'univers est celui du serveur, pas le dernier choix : %s",
    async (slot) => {
      localStorage.setItem('slayers-remains:theme', 'martial-arts');
      const themes = [{ theme: 1 }, { theme: 2 }] as const;
      await enter(withPlayers(PLAYING, ...themes), slot);
      const mine = slot === 'PLAYER_1' ? 'sci-fi' : 'western';
      expect(shownTheme()).toBe(mine);
      receive(withPlayers(FINISHED, ...themes));
      expect(shownTheme()).toBe(mine);
      click("Retour à l'accueil");
      expect(shownTheme()).toBe('martial-arts');
    },
  );

  test.each<[PlayerSlot]>([['PLAYER_1'], ['PLAYER_2']])(
    "l'attente montre son portail et un portail vide : %s",
    async (slot) => {
      localStorage.setItem('slayers-remains:theme', 'western');
      await enter(withPlayers(WAITING, { theme: 3 }, { theme: 3 }), slot);
      expect(images()).toEqual([portal('martial-arts'), portal('empty')]);
      expect([...document.querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual([
        'ToiArts martiaux',
        'Ton adversaireEn attente',
      ]);
    },
  );

  test.each([0, 1, 2, 3])(
    "au retour, l'écran de connexion prend l'univers de la place : %i",
    async (theme) => {
      const ids = ['medieval', 'sci-fi', 'western', 'martial-arts'];
      localStorage.setItem('slayers-remains:theme', ids[(theme + 1) % 4] ?? '');
      storage.saveTab({ ...SAVED, theme });
      session.resumeTab();
      show();
      expect(heading().textContent).toBe('Retour dans ta partie…');
      expect(shownTheme()).toBe(ids[theme]);
      await fail('UNREACHABLE');
      expect(shownTheme()).toBe(ids[theme]);
      await act(() => vi.advanceTimersByTimeAsync(2000));
      await fail('NOT_FOUND');
      expect(shownTheme()).toBe(ids[(theme + 1) % 4]);
    },
  );

  test("« Reprendre la partie » prend aussi l'univers de la place", () => {
    localStorage.setItem('slayers-remains:theme', 'martial-arts');
    storage.saveBrowser(SAVED);
    session = createGameSession(connector, storage);
    show();
    expect(shownTheme()).toBe('martial-arts');
    click('Reprendre la partie');
    expect(heading().textContent).toBe('Retour dans ta partie…');
    expect(shownTheme()).toBe('western');
  });

  test('choisir vite, puis créer aussitôt : aucun clic perdu', () => {
    show();
    const mouseClick = (element: Element) => fireEvent.click(element, { detail: 1 });
    mouseClick(screen.getByText('Sci-fi'));
    mouseClick(screen.getByText('Western'));
    expect(shownTheme()).toBe('western');
    mouseClick(button('Créer une partie'));
    expect(connector.attempts).toHaveLength(1);
  });

  test("le second clic d'un double clic ne change pas l'univers", async () => {
    await enter(FINISHED);
    fireEvent.click(button("Retour à l'accueil"), { detail: 1 });
    fireEvent.click(screen.getByText('Western'), { detail: 2 });
    expect(shownTheme()).toBe('medieval');
  });
});

describe('double clic', () => {
  /**
   * Clic à la souris ou au doigt. `detail` reste à 1 : certains navigateurs ne comptent pas les
   * touchers rapprochés.
   */
  const press = (name: string) => fireEvent.click(button(name), { detail: 1 });
  /** Le bouton du second clic est celui que le premier a fait apparaître sous le doigt. */
  function pressTwice(first: string, second: string, gapMs: number): void {
    press(first);
    vi.advanceTimersByTime(gapMs);
    press(second);
  }

  test.each([0, 80, 200, 499])(
    "« Créer une partie » n'est pas annulé par le second clic, %i ms après",
    (gapMs) => {
      show();
      pressTwice('Créer une partie', 'Annuler', gapMs);
      expect(heading().textContent).toBe('Création de la partie…');
      expect(connector.attempts).toHaveLength(1);
    },
  );

  test("« Rejoindre » n'est pas annulé par le second clic", () => {
    show();
    fireEvent.change(field(), { target: { value: CODE } });
    pressTwice('Rejoindre', 'Annuler', 80);
    expect(heading().textContent).toBe('Connexion à la partie…');
  });

  test.each(['Créer une partie', 'Rejoindre'])(
    '« Annuler » ne lance pas « %s », apparu dessous',
    (next) => {
      show();
      fireEvent.change(field(), { target: { value: CODE } });
      press('Créer une partie');
      vi.advanceTimersByTime(1000);
      pressTwice('Annuler', next, 80);
      expect(heading().textContent).toBe('Slayers Remains');
      expect(connector.attempts).toHaveLength(1);
    },
  );

  test("« Retour à l'accueil » ne crée pas une autre partie", async () => {
    await enter(FINISHED);
    pressTwice("Retour à l'accueil", 'Créer une partie', 80);
    expect(heading().textContent).toBe('Slayers Remains');
    expect(connector.attempts).toHaveLength(1);
  });

  test('dans la fenêtre : ni défaite immédiate, ni autre partie créée ensuite', async () => {
    await enter(PLAYING);
    pressTwice('Quitter la partie', 'Quitter quand même', 80);
    expect(dialog()).not.toBeNull();
    expect(connector.last.leave).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    pressTwice('Quitter quand même', 'Créer une partie', 80);
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expect(heading().textContent).toBe('Slayers Remains');
    expect(connector.attempts).toHaveLength(1);
  });

  test('une rafale de clics reste ignorée : chaque clic ignoré relance le délai', () => {
    show();
    pressTwice('Créer une partie', 'Annuler', 300);
    vi.advanceTimersByTime(300);
    press('Annuler');
    expect(heading().textContent).toBe('Création de la partie…');
    vi.advanceTimersByTime(500);
    press('Annuler');
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('cliquer dans un champ, puis aussitôt sur « Rejoindre », marche', () => {
    show();
    fireEvent.change(field(), { target: { value: CODE } });
    fireEvent.click(field(), { detail: 1 });
    vi.advanceTimersByTime(80);
    press('Rejoindre');
    expect(connector.attempts).toHaveLength(1);
  });

  test('choisir puis poser aussitôt marche, et un double clic ne pose qu’une fois', async () => {
    await enter(PLAYING);
    press('4 Prince');
    press('4 Prince');
    pressTwice('7 Chevalier', 'Poser cette carte', 80);
    expect(connector.last.play).toHaveBeenCalledExactlyOnceWith({ round: 0, card: 'BEATER' });
    // Le bouton disparaît : le second clic tombe sur celui qui prend sa place.
    expect(screen.queryByRole('button', { name: 'Poser cette carte' })).toBeNull();
    press('Quitter la partie');
    expect(dialog()).toBeNull();
    expect(connector.last.play).toHaveBeenCalledOnce();
  });

  test('deux clics séparés marchent tous les deux', () => {
    show();
    pressTwice('Créer une partie', 'Annuler', 500);
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('au clavier, deux appuis rapprochés marchent tous les deux', () => {
    show();
    // Entrée et Espace produisent un clic dont `detail` vaut 0.
    fireEvent.click(button('Créer une partie'), { detail: 0 });
    fireEvent.click(button('Annuler'), { detail: 0 });
    expect(connector.attempts).toHaveLength(1);
    expect(heading().textContent).toBe('Slayers Remains');
  });
});

describe('connexion en cours', () => {
  test('signale un essai raté et permet d’annuler', async () => {
    show();
    submitCode(CODE);
    await fail('UNREACHABLE');
    expect(screen.getByRole('status').textContent).toBe(
      'Le serveur ne répond pas. Nouvel essai en cours…',
    );
    click('Annuler');
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('quitter pendant une reprise demande une confirmation', () => {
    storage.saveTab(SAVED);
    session.resumeTab();
    show();
    click('Quitter la partie');
    expectDialog(
      'Quitter la partie ? Tu ne pourras plus y revenir. Si elle a commencé, tu la perdras.',
      'Quitter la partie',
    );
    expect(session.getState().status).toBe('CONNECTING');
    fireEvent.click(screen.getAllByRole('button', { name: 'Quitter la partie' })[1] as Element);
    expect(session.getState().status).toBe('HOME');
  });
});

describe('attente', () => {
  test("la fenêtre ouverte pendant une reprise se ferme à l'entrée", async () => {
    storage.saveTab(SAVED);
    session.resumeTab();
    show();
    click('Quitter la partie');
    expect(dialog()).not.toBeNull();
    await act(() => connector.last.enter());
    expect(heading().textContent).toBe('Ta partie est prête');
    expect(dialog()).toBeNull();
  });

  test('le créateur voit son code', async () => {
    await enter();
    expect(heading().textContent).toBe('Ta partie est prête');
    expect(document.activeElement).toBe(heading());
    expect(
      screen.getByText('Envoie ce code à ton adversaire. La partie commencera dès son arrivée.'),
    ).toBeTruthy();
    // Masqué au lecteur d'écran, qui lit la version épelée.
    expect(screen.getByText(CODE).getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('K, 7, M, 2, Q, X')).toBeTruthy();
    expect(screen.getByText('Tu joues sous le pseudo Léo.')).toBeTruthy();
    expect(document.title).toBe('Ta partie est prête - Slayers Remains');
  });

  test("l'invité attend le créateur, et part sans confirmation", async () => {
    await enter(WAITING, 'PLAYER_2');
    expect(heading().textContent).toBe('En attente du retour du créateur');
    expect(
      screen.getByText(
        "Ton adversaire, Léo, a créé cette partie. Elle commencera dès son retour. S'il ne revient pas, elle se fermera dans 6 minutes au plus.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Tu joues sous le pseudo Maëlle.')).toBeTruthy();
    expect(screen.queryByText(CODE)).toBeNull();
    click('Quitter');
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('copie réussie', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await enter();
    await act(async () => {
      click('Copier le code');
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(screen.getByText('Code copié').getAttribute('role')).toBe('status');
  });

  test.each([
    ['refusé', { clipboard: { writeText: () => Promise.reject(new Error('refus')) } }],
    ['absent', {}],
  ])('presse-papiers %s : le code est sélectionné', async (_case, navigator) => {
    vi.stubGlobal('navigator', navigator);
    await enter();
    await act(async () => {
      click('Copier le code');
      await Promise.resolve();
    });
    expect(
      screen.getByText('Copie impossible ici. Le code est sélectionné : copie-le toi-même.'),
    ).toBeTruthy();
    expect(window.getSelection()?.toString()).toBe(CODE);
  });

  test('stockage bloqué', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Refusé', 'SecurityError');
    });
    const warning =
      "Ton navigateur bloque l'enregistrement. Si tu fermes ou rafraîchis cette page, tu perdras ta place.";
    await enter();
    expect(screen.getByText(warning)).toBeTruthy();
    receive(PLAYING);
    expect(screen.getByText(warning)).toBeTruthy();
  });

  test.each<[PlayerSlot, string]>([
    ['PLAYER_1', 'Fermer la partie'],
    ['PLAYER_2', 'Quitter'],
  ])('connexion perdue, puis retrouvée : %s', async (slot, leaveLabel) => {
    await enter(WAITING, slot);
    const lost = 'Connexion perdue. Nouvel essai en cours…';
    expect(screen.queryByText(lost)).toBeNull();
    close('LOST');
    expect(screen.getByText(lost).getAttribute('role')).toBe('status');
    expect(button(leaveLabel)).toBeTruthy();
    await act(() => connector.last.enter(WAITING, slot));
    expect(screen.queryByText(lost)).toBeNull();
  });
});

describe('confirmation du départ', () => {
  test('le créateur ferme sa partie', async () => {
    await enter();
    click('Fermer la partie');
    const question = 'Fermer la partie ? Le code ne marchera plus.';
    expect(screen.getByRole('dialog', { name: question })).toBeTruthy();
    expect(document.activeElement).toBe(button('Rester'));

    click('Rester');
    expect(dialog()).toBeNull();
    expect(connector.last.leave).not.toHaveBeenCalled();

    click('Fermer la partie');
    fireEvent.click(screen.getAllByRole('button', { name: 'Fermer la partie' })[1] as Element);
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expect(heading().textContent).toBe('Slayers Remains');
  });

  const HIDDEN = { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' } as const;
  const ROUND_2: GameView = { ...PLAYING, rounds: [HIDDEN] };
  const ROUND_7: GameView = { ...PLAYING, rounds: Array<typeof HIDDEN>(6).fill(HIDDEN) };
  const REVEAL_1: GameView = { ...REVEALING, rounds: [] };
  const IN_GAME: [string, GameView, string, string][] = [
    [
      'pose, manche 1',
      PLAYING,
      'Quitter la partie ? Tu perdras immédiatement, sauf si elle a commencé il y a moins de 3 secondes.',
      'Quitter quand même',
    ],
    [
      'pose, manche 2',
      ROUND_2,
      'Quitter la partie ? Tu perdras immédiatement.',
      'Quitter et perdre',
    ],
    [
      'pose, manche 7',
      ROUND_7,
      'Quitter la partie ? Tu perdras immédiatement.',
      'Quitter et perdre',
    ],
    [
      'révélation, manche 1',
      REVEAL_1,
      "Quitter la partie ? Si elle n'est pas déjà décidée, tu perdras immédiatement.",
      'Quitter quand même',
    ],
    [
      'révélation, manche 2',
      REVEALING,
      "Quitter la partie ? Si elle n'est pas déjà décidée, tu perdras immédiatement.",
      'Quitter quand même',
    ],
  ];
  const OFFLINE =
    "Quitter la partie ? Tu ne pourras plus y revenir. Ton adversaire ne sera pas prévenu tout de suite. Si elle n'est pas déjà terminée, tu la perdras quand ton temps d'absence sera épuisé.";

  describe.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])('en jeu, %s', (slot) => {
    test.each(IN_GAME)('en ligne : %s', async (_case, game, question, accept) => {
      await enter(game, slot);
      click('Quitter la partie');
      expectDialog(question, accept);
      expect(connector.last.leave).not.toHaveBeenCalled();
      click(accept);
      expect(connector.last.leave).toHaveBeenCalledOnce();
      expect(heading().textContent).toBe('Slayers Remains');
    });

    test.each(IN_GAME)(
      'la fenêtre se ferme à la perte, puis au retour de la connexion : %s',
      async (_case, game, question, accept) => {
        await enter(game, slot);
        click('Quitter la partie');
        close('LOST');
        expect(dialog()).toBeNull();

        click('Quitter la partie');
        expectDialog(OFFLINE, 'Quitter quand même');
        await act(() => connector.last.enter(game, slot));
        expect(dialog()).toBeNull();

        click('Quitter la partie');
        expectDialog(question, accept);
      },
    );

    test('hors ligne, quitter ramène à l’accueil sans nouvel essai', async () => {
      await enter(PLAYING, slot);
      close('LOST');
      click('Quitter la partie');
      click('Quitter quand même');
      expect(heading().textContent).toBe('Slayers Remains');
      const { length } = connector.attempts;
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(connector.attempts).toHaveLength(length);
    });
  });

  test('créateur en attente : la fenêtre suit la connexion', async () => {
    await enter();
    click('Fermer la partie');
    close('LOST');
    expect(dialog()).toBeNull();

    click('Fermer la partie');
    expectDialog(
      'Quitter la partie ? Tu ne pourras plus y revenir, mais le code peut encore marcher pendant 6 minutes.',
      'Quitter quand même',
    );
    await act(() => connector.last.enter());
    expect(dialog()).toBeNull();

    click('Fermer la partie');
    expectDialog('Fermer la partie ? Le code ne marchera plus.', 'Fermer la partie');
  });

  test("hors ligne, l'invité en attente part toujours sans confirmation", async () => {
    await enter(WAITING, 'PLAYER_2');
    close('LOST');
    click('Quitter');
    expect(heading().textContent).toBe('Slayers Remains');
  });

  test('la fenêtre se ferme si la partie commence', async () => {
    await enter();
    click('Fermer la partie');
    expect(dialog()).not.toBeNull();
    receive(PLAYING);
    expect(dialog()).toBeNull();
    expect(connector.last.leave).not.toHaveBeenCalled();
    expect(heading().textContent).toBe('Partie en cours');
    expect(document.activeElement).toBe(heading());
  });

  test('elle se ferme à chaque phase, mais pas à chaque seconde', async () => {
    await enter(PLAYING);
    click('Quitter la partie');
    receive({ ...PLAYING, secondsLeft: 31 });
    expect(dialog()).not.toBeNull();
    receive(REVEAL_1);
    expect(dialog()).toBeNull();

    click('Quitter la partie');
    receive({ ...REVEAL_1, secondsLeft: 3 });
    expect(dialog()).not.toBeNull();
    receive(ROUND_2);
    expect(dialog()).toBeNull();

    click('Quitter la partie');
    receive(FINISHED);
    expect(dialog()).toBeNull();
    expect(connector.last.leave).not.toHaveBeenCalled();
  });

  test('elle se ferme aussi si la manche 2 arrive sans révélation reçue', async () => {
    await enter(PLAYING);
    click('Quitter la partie');
    receive(ROUND_2);
    expect(dialog()).toBeNull();
  });
});

describe('partie commencée', () => {
  test.each<[PlayerSlot, string[]]>([
    ['PLAYER_1', ['Ton adversaire : Maëlle', 'Toi : Léo']],
    ['PLAYER_2', ['Ton adversaire : Léo', 'Toi : Maëlle']],
  ])("affiche l'adversaire en haut et soi en bas pour %s", async (slot, names) => {
    const shownNames = () =>
      [...document.querySelectorAll('.player > :first-child')].map((name) => name.textContent);
    await enter(PLAYING, slot);
    expect(heading().textContent).toBe('Partie en cours');
    expect(shownNames()).toEqual(names);
    receive(FINISHED);
    expect(shownNames()).toEqual(names);
  });

  test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])(
    'deux pseudos identiques restent distingués pour %s',
    async (slot) => {
      await enter(withPlayers(PLAYING, {}, { nickname: 'Léo' }), slot);
      expect(screen.getByRole('region', { name: 'Toi' }).textContent).toContain('Toi : Léo');
      expect(screen.getByRole('region', { name: 'Ton adversaire' }).textContent).toContain(
        'Ton adversaire : Léo',
      );
    },
  );

  test('hors ligne, la pose est bloquée ; au retour, elle marche', async () => {
    await enter(PLAYING);
    const first = connector.last;
    click('7 Chevalier');
    close('LOST');
    expect(button('Poser cette carte').getAttribute('aria-disabled')).toBe('true');
    click('Poser cette carte');
    expect(first.play).not.toHaveBeenCalled();

    await act(() => connector.last.enter(PLAYING));
    expect(button('Poser cette carte').getAttribute('aria-disabled')).toBe('false');
    click('Poser cette carte');
    expect(first.play).not.toHaveBeenCalled();
    expect(connector.last.play).toHaveBeenCalledExactlyOnceWith({ round: 0, card: 'BEATER' });
  });

  test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])(
    'une coupure en jeu est annoncée une seule fois, puis disparaît : %s',
    async (slot) => {
      await enter(PLAYING, slot);
      close('LOST');
      expect(screen.getAllByText(/Connexion perdue|Nouvel essai/)).toHaveLength(2);
      expect(screen.getByRole('heading', { name: 'Connexion perdue' })).toBeTruthy();
      expect(screen.queryByText('Connexion perdue. Nouvel essai en cours…')).toBeNull();
      await act(() => connector.last.enter(PLAYING, slot));
      expect(screen.queryByText(/Connexion perdue|Nouvel essai/)).toBeNull();
    },
  );

  test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])(
    "une coupure sur le résultat ne change rien à l'écran : %s",
    async (slot) => {
      await enter(PLAYING, slot);
      receive(FINISHED);
      const html = document.body.innerHTML;
      close('LOST');
      close('LOST');
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(document.body.innerHTML).toBe(html);
      expect(connector.attempts).toHaveLength(1);
      click("Retour à l'accueil");
      expect(heading().textContent).toBe('Slayers Remains');
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  test.each<PlayerSlot>(['PLAYER_1', 'PLAYER_2'])(
    'gagnée par REMOVAL : ni carte perdante, ni changement après une coupure : %s',
    async (slot) => {
      const themes = [{ theme: 1 }, { theme: 3 }] as const;
      await enter(withPlayers(PLAYING, ...themes), slot);
      const cards = {
        PLAYER_1: { card: 'REMOVAL', finalValue: 1, isPowerCancelled: false },
        PLAYER_2: { card: 'BEATER', finalValue: 7, isPowerCancelled: false },
      } as const;
      const outcome = { winner: 'PLAYER_1', reason: 'REMOVAL', points: 0 } as const;
      const revealed = { ...REVEALING, rounds: [], revealedRound: { ...cards, ...outcome } };
      receive(withPlayers(revealed, ...themes));
      expect(document.body.innerHTML).toContain('Sumo');

      const end: GameView = {
        ...FINISHED,
        phase: 'FINISHED',
        revealedRound: undefined,
        rounds: [{ PLAYER_1: 'REMOVAL', PLAYER_2: 'HIDDEN' }],
        result: { winner: 'PLAYER_1', reason: 'REMOVAL' },
      };
      receive(withPlayers(end, ...themes));
      const html = () => document.documentElement.outerHTML;
      const shown = html();
      expect(document.body.textContent).toContain('«\u00A0Virus\u00A0»');
      expect(shown).not.toMatch(/Chevalier|Cyborg|Maire|Sumo|BEATER|valeur 7/i);

      close('LOST');
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(html()).toBe(shown);
      click("Retour à l'accueil");
      expect(heading().textContent).toBe('Slayers Remains');
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  test("n'écrit aucune carte dans le stockage, l'adresse, le titre ni la console", async () => {
    const consoleText = watchConsole();
    await enter(PLAYING);
    click('7 Chevalier');
    click('Poser cette carte');
    receive(REVEALING);
    const places = [
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.history.state]),
      window.location.href,
      document.title,
      consoleText(),
    ].join(' ');
    expect(places).not.toMatch(/BEATER|REVEAL|BOOST|Chevalier|Voyante|Forgeron/);
  });

  test('la fin ramène à l’accueil sans confirmation', async () => {
    await enter(PLAYING);
    receive(FINISHED);
    expect(heading().textContent).toBe('La partie est terminée.');
    expect(document.activeElement).toBe(heading());
    expect(screen.queryByText(/^Manche \d sur 7/)).toBeNull();
    click("Retour à l'accueil");
    expect(heading().textContent).toBe('Slayers Remains');
  });
});
