// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CloseReason, ConnectFailure } from './game-connector';
import { createGameSession, type GameSession, type Notice } from './game-session';
import { createSeatStorage, type SavedSeat } from './seat-storage';
import { FakeConnector, FINISHED, PLAYING, privateView, REVEALING, WAITING } from './test-helpers';

const CODE = 'K7M2QX';
const NICKNAME = 'Léo';
const SAVED = { code: CODE, seatKey: 'a'.repeat(32), nickname: 'Zoé_1' };
const OTHER = { code: 'ABCDEF', seatKey: 'b'.repeat(32), nickname: 'Max' };

const storage = createSeatStorage();
let connector: FakeConnector;
let session: GameSession;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  connector = new FakeConnector();
  session = createGameSession(connector, storage);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const home = (notice: Notice | null, canResume = false) => ({ status: 'HOME', notice, canResume });
const connecting = (intent: string, isRetrying = false) => ({
  status: 'CONNECTING',
  intent,
  isRetrying,
});

/** Session qui reprend SAVED, comme après un rafraîchissement. */
function resumeSaved(): void {
  storage.saveTab(SAVED);
  storage.saveBrowser(SAVED);
  session.resumeTab();
}

function expectStored(tab: SavedSeat | null, browser: SavedSeat | null): void {
  expect(storage.readTab()).toEqual(tab);
  expect(storage.readBrowser()).toEqual(browser);
}

describe('depuis l’accueil', () => {
  test("l'accueil propose la reprise si une partie est enregistrée", () => {
    expect(session.getState()).toEqual(home(null));
    storage.saveBrowser(SAVED);
    expect(createGameSession(connector, storage).getState()).toEqual(home(null, true));
  });

  test('chaque demande lance une seule connexion, même en double', () => {
    session.create(NICKNAME);
    session.create(NICKNAME);
    session.join(CODE, NICKNAME);
    session.resume();
    session.resumeTab();
    expect(session.getState()).toEqual(connecting('CREATE'));
    expect(connector.attempts).toHaveLength(1);
    expect(connector.last.code).toBeNull();
  });

  test('le pseudo est envoyé et enregistré avec la place', async () => {
    session.create(NICKNAME);
    expect(connector.last.nickname).toBe(NICKNAME);
    await connector.last.open();
    expect(storage.readTab()?.nickname).toBe(NICKNAME);
    expect(storage.readBrowser()?.nickname).toBe(NICKNAME);
    session.leave();

    session.join(CODE, 'Max');
    expect(connector.last.nickname).toBe('Max');
    expect(storage.readTab()?.nickname).toBe('Max');
  });

  test('rejoindre utilise le code', () => {
    session.join(CODE, NICKNAME);
    expect(session.getState()).toEqual(connecting('JOIN'));
    expect(connector.last.code).toBe(CODE);
  });

  test('reprendre utilise la place du navigateur et la donne à l’onglet', () => {
    storage.saveBrowser(SAVED);
    session.resume();
    expect(session.getState()).toEqual(connecting('RESUME'));
    expect(connector.last).toMatchObject(SAVED);
    expectStored(SAVED, SAVED);
  });

  test('reprendre une partie effacée entre-temps prévient le joueur', () => {
    session.resume();
    expect(session.getState()).toEqual(home('EXPIRED'));
    expect(connector.attempts).toHaveLength(0);
  });

  test("après un rafraîchissement, seule la place de l'onglet est reprise", () => {
    storage.saveBrowser(SAVED);
    session.resumeTab();
    expect(connector.attempts).toHaveLength(0);

    storage.saveTab(OTHER);
    session.resumeTab();
    expect(session.getState()).toEqual(connecting('RESUME'));
    expect(connector.last).toMatchObject(OTHER);
  });
});

describe('connexion', () => {
  test.each(['jeu puis main', 'main puis jeu'])('attend les deux vues : %s', async (order) => {
    session.create(NICKNAME);
    const { events } = connector.last;
    await connector.last.open();
    const views = [() => events.onGame(WAITING), () => events.onPrivateView(privateView())];
    if (order === 'main puis jeu') views.reverse();

    views[0]?.();
    expect(session.getState()).toEqual(connecting('CREATE'));
    views[1]?.();
    expect(session.getState()).toEqual({
      status: 'IN_ROOM',
      code: CODE,
      game: WAITING,
      mine: privateView(),
      isOnline: true,
      isSaved: true,
    });
  });

  test.each<ConnectFailure>(['UNREACHABLE', 'NOT_FOUND', 'REFUSED'])(
    'une création ratée (%s) revient à l’accueil sans nouvel essai',
    async (failure) => {
      session.create(NICKNAME);
      await connector.last.fail(failure);
      expect(session.getState()).toEqual(home('UNREACHABLE'));
      vi.advanceTimersByTime(60_000);
      expect(connector.attempts).toHaveLength(1);
    },
  );

  test.each([
    ['JOIN', () => session.join(CODE, NICKNAME)],
    ['RESUME', resumeSaved],
  ])('%s : essai toutes les 2 secondes, un à la fois, avec la même clé', async (intent, start) => {
    start();
    const { seatKey, nickname } = connector.last;
    for (let count = 1; count <= 3; count++) {
      expect(connector.attempts).toHaveLength(count);
      // Tant que l'essai n'a pas répondu, aucun autre ne part.
      vi.advanceTimersByTime(30_000);
      expect(connector.attempts).toHaveLength(count);

      await connector.last.fail('UNREACHABLE');
      expect(session.getState()).toEqual(connecting(intent, true));
      vi.advanceTimersByTime(1999);
      expect(connector.attempts).toHaveLength(count);
      vi.advanceTimersByTime(1);
      expect(connector.attempts).toHaveLength(count + 1);
      expect(connector.last).toMatchObject({ code: CODE, seatKey, nickname });
    }
  });

  test('une coupure avant la première vue relance un essai avec la même clé', async () => {
    session.join(CODE, NICKNAME);
    const { seatKey, nickname } = connector.last;
    await connector.last.open();
    connector.last.close('LOST');
    expect(session.getState()).toEqual(connecting('JOIN', true));
    vi.advanceTimersByTime(2000);
    expect(connector.last).toMatchObject({ code: CODE, seatKey, nickname });
    expect(connector.attempts).toHaveLength(2);
  });

  test('une création coupée après la réponse reprend le salon créé', async () => {
    session.create(NICKNAME);
    const { seatKey, nickname } = connector.last;
    await connector.last.open();
    connector.last.close('LOST');
    expect(session.getState()).toEqual(connecting('RESUME', true));
    vi.advanceTimersByTime(2000);
    expect(connector.last).toMatchObject({ code: CODE, seatKey, nickname });
  });

  test.each<[ConnectFailure, Notice, Notice]>([
    ['NOT_FOUND', 'NOT_FOUND', 'EXPIRED'],
    ['REFUSED', 'FULL', 'SEAT_LOST'],
  ])('%s donne %s en rejoignant et %s en reprenant', async (failure, joined, resumed) => {
    session.join(CODE, NICKNAME);
    await connector.last.fail(failure);
    expect(session.getState()).toEqual(home(joined));

    resumeSaved();
    await connector.last.fail(failure);
    expect(session.getState()).toEqual(home(resumed));
    vi.advanceTimersByTime(60_000);
    expect(connector.attempts).toHaveLength(2);
  });
});

describe('dans le salon', () => {
  test('chaque nouvelle vue est affichée', async () => {
    session.create(NICKNAME);
    await connector.last.enter();
    connector.last.events.onGame(PLAYING);
    expect(session.getState()).toMatchObject({ game: PLAYING, mine: privateView() });
    const mine = { ...privateView(), hasBoost: true };
    connector.last.events.onPrivateView(mine);
    expect(session.getState()).toMatchObject({ game: PLAYING, mine });
  });

  test('une coupure relance un essai aussitôt, puis toutes les 2 secondes', async () => {
    session.create(NICKNAME);
    await connector.last.enter(PLAYING);
    const { seatKey, nickname } = connector.last;

    connector.last.close('LOST');
    expect(session.getState()).toMatchObject({ status: 'IN_ROOM', game: PLAYING, isOnline: false });
    expect(connector.attempts).toHaveLength(2);
    expect(connector.last).toMatchObject({ code: CODE, seatKey, nickname });

    await connector.last.fail('UNREACHABLE');
    vi.advanceTimersByTime(1999);
    expect(connector.attempts).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(connector.attempts).toHaveLength(3);

    // Coupé avant les vues : pas de boucle sans pause.
    await connector.last.open();
    connector.last.close('LOST');
    expect(connector.attempts).toHaveLength(3);
    vi.advanceTimersByTime(2000);
    expect(connector.attempts).toHaveLength(4);
    expect(connector.last.seatKey).toBe(seatKey);
  });

  test('le retour attend les deux nouvelles vues', async () => {
    session.create(NICKNAME);
    await connector.last.enter(PLAYING);
    connector.last.close('LOST');
    await connector.last.open();
    connector.last.events.onGame(REVEALING);
    expect(session.getState()).toMatchObject({ isOnline: false, game: PLAYING });
    connector.last.events.onPrivateView(privateView());
    expect(session.getState()).toMatchObject({ isOnline: true, game: REVEALING });
  });

  test.each<[ConnectFailure, Notice]>([
    ['NOT_FOUND', 'EXPIRED'],
    ['REFUSED', 'SEAT_LOST'],
  ])('hors ligne, %s ramène à l’accueil avec %s', async (failure, notice) => {
    // Même pour un joueur entré avec un code : il ne s'agit plus d'une saisie erronée.
    session.join(CODE, NICKNAME);
    await connector.last.enter(PLAYING, 'PLAYER_2');
    connector.last.close('LOST');
    await connector.last.fail(failure);
    expect(session.getState()).toEqual(home(notice));
    expectStored(null, null);
  });

  test.each<[CloseReason, Notice, boolean]>([
    ['REPLACED', 'REPLACED', true],
    ['ROOM_CLOSED', 'ROOM_CLOSED', false],
    ['LEFT', 'EXPIRED', false],
  ])('%s ramène à l’accueil avec %s, sans nouvel essai', async (reason, notice, canResume) => {
    // Avant puis après les vues.
    resumeSaved();
    await connector.last.open();
    connector.last.close(reason);
    expect(session.getState()).toEqual(home(notice, canResume));
    expectStored(null, canResume ? SAVED : null);

    resumeSaved();
    await connector.last.enter();
    connector.last.close(reason);
    expect(session.getState()).toEqual(home(notice, canResume));
    expectStored(null, canResume ? SAVED : null);

    vi.advanceTimersByTime(60_000);
    expect(connector.attempts).toHaveLength(2);
  });
});

describe('départ', () => {
  test('pendant la connexion : une réussite tardive est quittée', async () => {
    session.join(CODE, NICKNAME);
    const attempt = connector.last;
    attempt.reserve();
    session.leave();
    expect(session.getState()).toEqual(home(null));
    expect(attempt.signal.aborted).toBe(true);

    await attempt.enter(PLAYING, 'PLAYER_2');
    expect(attempt.leave).toHaveBeenCalledOnce();
    expect(session.getState()).toEqual(home(null));
    expectStored(null, null);
  });

  test("pendant la connexion : une réussite tardive n'interrompt pas la partie suivante", async () => {
    session.create(NICKNAME);
    const first = connector.last;
    first.reserve();
    session.leave();
    session.create(NICKNAME);
    const second = connector.last;

    await first.open('ABCDEF');
    expect(first.leave).toHaveBeenCalledOnce();
    await second.enter();
    expect(second.leave).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ status: 'IN_ROOM', code: CODE });
  });

  test("pendant la connexion : l'échec de l'essai annulé n'en relance aucun", async () => {
    session.join(CODE, NICKNAME);
    session.leave();
    await vi.advanceTimersByTimeAsync(5000);
    expect(session.getState()).toEqual(home(null));
    expect(connector.attempts).toHaveLength(1);
  });

  test("pendant la connexion : l'échec de l'essai annulé n'arrête pas la création suivante", async () => {
    session.create(NICKNAME);
    session.leave();
    session.create(NICKNAME);
    await vi.advanceTimersByTimeAsync(5000);
    expect(session.getState()).toEqual(connecting('CREATE'));
    expect(connector.last.signal.aborted).toBe(false);

    await connector.last.enter();
    expect(session.getState()).toMatchObject({ status: 'IN_ROOM', code: CODE });
    expect(connector.attempts).toHaveLength(2);
  });

  test("pendant l'attente entre deux essais : aucun autre ne part", async () => {
    session.join(CODE, NICKNAME);
    await connector.last.fail('UNREACHABLE');
    session.leave();
    vi.advanceTimersByTime(60_000);
    expect(connector.attempts).toHaveLength(1);
  });

  test("après l'entrée mais avant les vues", async () => {
    session.create(NICKNAME);
    await connector.last.open();
    session.leave();
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expectStored(null, null);
  });

  test("dans le salon : l'accueil s'affiche sans attendre le serveur", async () => {
    session.create(NICKNAME);
    await connector.last.enter();
    session.leave();
    session.leave();
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expect(session.getState()).toEqual(home(null));
    expectStored(null, null);
  });

  test('hors ligne : le retour tardif est quitté', async () => {
    session.create(NICKNAME);
    await connector.last.enter(PLAYING);
    connector.last.close('LOST');
    connector.last.reserve();
    session.leave();
    await connector.last.open();
    expect(connector.last.leave).toHaveBeenCalledOnce();
    expect(session.getState()).toEqual(home(null));
  });
});

test("un événement tardif d'un ancien essai est ignoré", async () => {
  session.create(NICKNAME);
  const old = connector.last;
  await old.enter(PLAYING);
  old.close('LOST');
  await connector.last.enter(PLAYING);
  const state = session.getState();

  old.events.onGame(FINISHED);
  old.events.onPrivateView(privateView('PLAYER_2'));
  old.close('REPLACED');
  old.close('LOST');
  expect(session.getState()).toBe(state);
  expect(connector.attempts).toHaveLength(2);

  session.leave();
  const last = connector.last;
  last.events.onGame(PLAYING);
  last.close('ROOM_CLOSED');
  expect(session.getState()).toEqual(home(null));
});

describe('clé secrète', () => {
  test('rejoindre : écrite dans l’onglet avant, dans le navigateur après', async () => {
    storage.saveBrowser(OTHER);
    session.join(CODE, NICKNAME);
    const seat = { code: CODE, seatKey: connector.last.seatKey, nickname: NICKNAME };
    expectStored(seat, OTHER);
    await connector.last.open();
    expectStored(seat, seat);
  });

  test('créer : écrite partout dès la réponse', async () => {
    session.create(NICKNAME);
    expectStored(null, null);
    await connector.last.open();
    const seat = { code: CODE, seatKey: connector.last.seatKey, nickname: NICKNAME };
    expectStored(seat, seat);
  });

  test.each<ConnectFailure>(['NOT_FOUND', 'REFUSED'])(
    'un code refusé (%s) garde une autre partie enregistrée',
    async (failure) => {
      storage.saveBrowser(OTHER);
      session.join(CODE, NICKNAME);
      await connector.last.fail(failure);
      expectStored(null, OTHER);
      expect(session.getState()).toMatchObject({ canResume: true });
    },
  );

  test('partie finie : gardée dans l’onglet, effacée du navigateur', async () => {
    session.create(NICKNAME);
    await connector.last.enter(PLAYING);
    const seat = { code: CODE, seatKey: connector.last.seatKey, nickname: NICKNAME };
    expectStored(seat, seat);
    connector.last.events.onGame(FINISHED);
    expectStored(seat, null);
  });

  test("revoir une partie finie ne touche pas à celle d'un autre onglet", async () => {
    storage.saveTab(SAVED);
    storage.saveBrowser(OTHER);
    session.resumeTab();
    await connector.last.enter(FINISHED);
    expectStored(SAVED, OTHER);
    session.leave();
    expectStored(null, OTHER);
  });

  test.each<ConnectFailure>(['NOT_FOUND', 'REFUSED'])(
    'reprise refusée (%s) : effacée partout',
    async (failure) => {
      resumeSaved();
      await connector.last.fail(failure);
      expectStored(null, null);
    },
  );

  test('saisir le code déjà enregistré tire une nouvelle clé', () => {
    storage.saveBrowser(SAVED);
    session.join(SAVED.code, NICKNAME);
    expect(connector.last.seatKey).not.toBe(SAVED.seatKey);
  });

  test('32 caractères hexadécimaux, différents à chaque partie', () => {
    const keys = Array.from({ length: 20 }, () => {
      session.create(NICKNAME);
      const { seatKey } = connector.last;
      session.leave();
      return seatKey;
    });
    keys.forEach((key) => expect(key).toMatch(/^[0-9a-f]{32}$/));
    expect(new Set(keys).size).toBe(20);
  });

  test('un petit octet garde son zéro', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(5) });
    session.create(NICKNAME);
    expect(connector.last.seatKey).toBe('05'.repeat(16));
  });

  test('sans crypto, le joueur est prévenu', () => {
    vi.stubGlobal('crypto', undefined);
    session.create(NICKNAME);
    expect(session.getState()).toEqual(home('UNSUPPORTED'));
    session.join(CODE, NICKNAME);
    expect(session.getState()).toEqual(home('UNSUPPORTED'));
    expect(connector.attempts).toHaveLength(0);
  });

  test('stockage bloqué : la partie marche et le signale', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Refusé', 'SecurityError');
    });
    session.create(NICKNAME);
    await connector.last.enter();
    expect(session.getState()).toMatchObject({ status: 'IN_ROOM', isSaved: false });
  });
});

describe('un seul des deux stockages refuse', () => {
  const refuse = () => false;

  test.each([
    ["créer, refus de l'onglet", { saveTab: refuse }, () => session.create(NICKNAME)],
    ['créer, refus du navigateur', { saveBrowser: refuse }, () => session.create(NICKNAME)],
    ["rejoindre, refus de l'onglet", { saveTab: refuse }, () => session.join(CODE, NICKNAME)],
    ['rejoindre, refus du navigateur', { saveBrowser: refuse }, () => session.join(CODE, NICKNAME)],
    ["reprendre, refus de l'onglet", { saveTab: refuse }, () => session.resume()],
  ])('%s : le joueur est prévenu', async (_case, refusal, start) => {
    storage.saveBrowser(SAVED);
    session = createGameSession(connector, { ...storage, ...refusal });
    start();
    await connector.last.enter();
    expect(session.getState()).toMatchObject({ status: 'IN_ROOM', isSaved: false });
  });
});

test('getState rend le même objet tant que rien ne change', async () => {
  const listener = vi.fn();
  const unsubscribe = session.subscribe(listener);
  expect(session.getState()).toBe(session.getState());

  session.join(CODE, NICKNAME);
  await connector.last.fail('UNREACHABLE');
  expect(listener).toHaveBeenCalledTimes(2);
  const state = session.getState();
  vi.advanceTimersByTime(2000);
  await connector.last.fail('UNREACHABLE');
  expect(session.getState()).toBe(state);
  expect(listener).toHaveBeenCalledTimes(2);

  unsubscribe();
  session.leave();
  expect(listener).toHaveBeenCalledTimes(2);
});
