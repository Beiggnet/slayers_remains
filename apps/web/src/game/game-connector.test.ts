// @vitest-environment jsdom
import { Client, MatchMakeError, Protocol, Room } from '@colyseus/sdk';
import { GAME_ROOM, PLAY_CARD, PRIVATE_VIEW } from '@slayers-remains/shared';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ConnectError, createGameConnector, type RoomEvents } from './game-connector';
import { PLAYING, privateView, watchConsole } from './test-helpers';

const KEY = 'c0ffee00'.repeat(4);
const NICKNAME = 'Zorglub_42';
const OPTIONS = { seatKey: KEY, nickname: NICKNAME, theme: 2 };
const signal = new AbortController().signal;

/** Un salon du SDK, réduit à ce que le connecteur utilise. */
function createFakeRoom() {
  return {
    roomId: 'K7M2QX',
    reconnection: { enabled: true },
    send: vi.fn(),
    ping: vi.fn<(callback: (ms: number) => void) => void>(),
    leave: vi.fn(() => new Promise<number>(() => undefined)),
    onStateChange: vi.fn<(listener: (state: { toJSON(): unknown }) => void) => void>(),
    onMessage: vi.fn<(type: string, listener: (message: unknown) => void) => void>(),
    onLeave: vi.fn<(listener: (code: number) => void) => void>(),
  };
}

function createEvents() {
  return {
    onGame: vi.fn<RoomEvents['onGame']>(),
    onPrivateView: vi.fn<RoomEvents['onPrivateView']>(),
    onClose: vi.fn<RoomEvents['onClose']>(),
  };
}

let room: ReturnType<typeof createFakeRoom>;
let events: ReturnType<typeof createEvents>;

beforeEach(() => {
  room = createFakeRoom();
  events = createEvents();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const useFakeRoom = (method: 'create' | 'joinById') =>
  vi.spyOn(Client.prototype, method).mockResolvedValue(room as never);

test('crée ou rejoint le bon salon, avec ses options', async () => {
  const create = useFakeRoom('create');
  const joinById = useFakeRoom('joinById');
  const connector = createGameConnector();

  const link = await connector.create(OPTIONS, events, signal);
  await connector.join('ABCDEF', OPTIONS, events, signal);

  expect(link.code).toBe('K7M2QX');
  expect(create).toHaveBeenCalledExactlyOnceWith(GAME_ROOM, OPTIONS);
  expect(joinById).toHaveBeenCalledExactlyOnceWith('ABCDEF', OPTIONS);
});

test('désactive la reprise automatique du SDK', async () => {
  useFakeRoom('create');
  await createGameConnector().create(OPTIONS, events, signal);
  expect(room.reconnection.enabled).toBe(false);
});

test("transmet une copie de l'état et la vue privée", async () => {
  useFakeRoom('create');
  await createGameConnector().create(OPTIONS, events, signal);

  room.onStateChange.mock.calls[0]?.[0]({ toJSON: () => PLAYING });
  expect(events.onGame).toHaveBeenCalledExactlyOnceWith(PLAYING);

  expect(room.onMessage.mock.calls[0]?.[0]).toBe(PRIVATE_VIEW);
  room.onMessage.mock.calls[0]?.[1](privateView());
  expect(events.onPrivateView).toHaveBeenCalledExactlyOnceWith(privateView());
});

test('envoie la carte posée et sa manche', async () => {
  useFakeRoom('create');
  const link = await createGameConnector().create(OPTIONS, events, signal);
  link.play({ round: 2, card: 'BOOST' });
  expect(room.send).toHaveBeenCalledExactlyOnceWith(PLAY_CARD, { round: 2, card: 'BOOST' });
});

test('quitte sans attendre la réponse du serveur', async () => {
  useFakeRoom('create');
  const link = await createGameConnector().create(OPTIONS, events, signal);
  expect(link.leave()).toBeUndefined();
  expect(room.leave).toHaveBeenCalledExactlyOnceWith();
});

test.each([
  [4000, 'LEFT'],
  [4001, 'LOST'],
  [4100, 'REPLACED'],
  [4101, 'ROOM_CLOSED'],
  [1001, 'LOST'],
  [1005, 'LOST'],
  [1006, 'LOST'],
  [4010, 'LOST'],
])('la fermeture %i donne %s', async (code, reason) => {
  useFakeRoom('create');
  await createGameConnector().create(OPTIONS, events, signal);
  room.onLeave.mock.calls[0]?.[0](code);
  expect(events.onClose).toHaveBeenCalledExactlyOnceWith(reason);
});

describe('contrôle de la connexion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useFakeRoom('create');
  });

  const open = () => createGameConnector().create(OPTIONS, events, signal);
  /** Le serveur répond au dernier contrôle. */
  const answer = () => room.ping.mock.lastCall?.[0](20);
  /** L'onglet gèle : l'heure avance, mais ni les minuteurs ni les réponses. */
  const freeze = (ms: number) => vi.setSystemTime(Date.now() + ms);

  test('toutes les 5 secondes, tant que le serveur répond', async () => {
    await open();
    vi.advanceTimersByTime(4999);
    expect(room.ping).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    for (let count = 1; count <= 20; count++) {
      expect(room.ping).toHaveBeenCalledTimes(count);
      // Même une réponse lente compte, si elle arrive avant le contrôle suivant.
      vi.advanceTimersByTime(4999);
      answer();
      vi.advanceTimersByTime(1);
    }
    expect(events.onClose).not.toHaveBeenCalled();
    expect(room.leave).not.toHaveBeenCalled();
  });

  test('un silence signale une seule coupure, puis ferme sans départ volontaire', async () => {
    await open();
    events.onClose.mockImplementation(() => expect(room.leave).not.toHaveBeenCalled());
    vi.advanceTimersByTime(9999);
    expect(events.onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
    expect(room.leave).toHaveBeenCalledExactlyOnceWith(false);
    expect(room.ping).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('une connexion déclarée perdue ne change plus rien, même si elle se réveille', async () => {
    await open();
    vi.advanceTimersByTime(10_000);
    answer();
    room.onStateChange.mock.calls[0]?.[0]({ toJSON: () => PLAYING });
    room.onMessage.mock.calls[0]?.[1](privateView());
    // La place a été reprise par la nouvelle connexion : ce n'est pas un autre onglet.
    room.onLeave.mock.calls[0]?.[0](4100);
    vi.advanceTimersByTime(60_000);
    expect(events.onGame).not.toHaveBeenCalled();
    expect(events.onPrivateView).not.toHaveBeenCalled();
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
    expect(room.leave).toHaveBeenCalledOnce();
  });

  test.each([0, 5000])('plus aucun contrôle après le départ, %i ms après', async (ms) => {
    const link = await open();
    vi.advanceTimersByTime(ms);
    link.leave();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(room.leave).toHaveBeenCalledExactlyOnceWith();
    expect(events.onClose).not.toHaveBeenCalled();
  });

  test.each([0, 5000])('plus aucun contrôle après la fermeture, %i ms après', async (ms) => {
    await open();
    vi.advanceTimersByTime(ms);
    room.onLeave.mock.calls[0]?.[0](1006);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
    expect(room.leave).not.toHaveBeenCalled();
  });

  test('un onglet qui gèle puis repart ne déclare aucune fausse coupure', async () => {
    await open();
    for (let count = 0; count < 5; count++) {
      // Un contrôle part, puis l'onglet gèle avant de lire la réponse.
      vi.advanceTimersByTime(5000);
      freeze(60_000);
      vi.advanceTimersByTime(5000);
      answer();
      vi.advanceTimersByTime(5000);
      answer();
    }
    expect(events.onClose).not.toHaveBeenCalled();
  });

  test('après un gel, une connexion muette est déclarée perdue au contrôle suivant', async () => {
    await open();
    vi.advanceTimersByTime(5000);
    freeze(60_000);
    vi.advanceTimersByTime(5000);
    expect(events.onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
  });

  test.each([
    [900, 1],
    [1100, 0],
  ])('seul un retard de plus d’une seconde laisse un délai : %i ms', async (ms, closed) => {
    await open();
    vi.advanceTimersByTime(5000);
    freeze(ms);
    vi.advanceTimersByTime(5000);
    expect(events.onClose).toHaveBeenCalledTimes(closed);
    vi.advanceTimersByTime(5000);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
  });

  test('des contrôles toujours en retard finissent par voir la coupure', async () => {
    await open();
    for (let count = 0; count < 3; count++) {
      freeze(55_000);
      vi.advanceTimersByTime(5000);
    }
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
  });

  /** Le vrai salon du SDK, sur une fausse connexion. */
  async function openRealRoom() {
    const connection = { isOpen: true, send: vi.fn<(data: Uint8Array) => void>(), close: vi.fn() };
    const sent: number[][] = [];
    connection.send.mockImplementation((data) => sent.push([...data]));
    const realRoom = new Room(GAME_ROOM);
    realRoom.connection = connection as never;
    vi.spyOn(Client.prototype, 'create').mockResolvedValue(realRoom as never);
    await createGameConnector().create(OPTIONS, events, signal);
    const reply = () =>
      realRoom['onMessageCallback']({
        data: new Uint8Array([Protocol.PING]).buffer,
      } as MessageEvent);
    return { connection, sent, reply };
  }

  test('avec le vrai SDK : une réponse suffit, un silence ne quitte pas la partie', async () => {
    const { connection, sent, reply } = await openRealRoom();
    vi.advanceTimersByTime(5000);
    reply();
    vi.advanceTimersByTime(5000);
    expect(events.onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
    expect(connection.close).toHaveBeenCalledExactlyOnceWith();
    // Aucun message de départ : le serveur y verrait une défaite.
    expect(sent).toEqual([[Protocol.PING], [Protocol.PING]]);
  });

  test('avec le vrai SDK : une connexion en train de se fermer est déclarée perdue', async () => {
    const { connection, sent } = await openRealRoom();
    connection.isOpen = false;
    vi.advanceTimersByTime(10_000);
    expect(events.onClose).toHaveBeenCalledExactlyOnceWith('LOST');
    expect(sent).toEqual([]);
  });
});

test.each([
  [new MatchMakeError('secret', 522), 'NOT_FOUND'],
  [new MatchMakeError('secret', 525), 'REFUSED'],
  [new MatchMakeError('secret', 524), 'UNREACHABLE'],
  [new MatchMakeError('secret', 500), 'UNREACHABLE'],
  [new Error('secret'), 'UNREACHABLE'],
  ['secret', 'UNREACHABLE'],
])("l'erreur %o donne %s, sans son message", async (error, failure) => {
  vi.spyOn(Client.prototype, 'joinById').mockRejectedValue(error);
  const joining = createGameConnector().join('K7M2QX', OPTIONS, events, signal);

  const received: unknown = await joining.catch((reason: unknown) => reason);
  expect(received).toBeInstanceOf(ConnectError);
  expect(received).toMatchObject({ failure, message: failure });
  expect((received as Error).cause).toBeUndefined();
});

describe.each(['create', 'join'] as const)(
  "%s n'écrit ni la clé ni le pseudo dans la console",
  (method) => {
    const open = () => {
      const connector = createGameConnector();
      return method === 'create'
        ? connector.create(OPTIONS, events, signal)
        : connector.join('K7M2QX', OPTIONS, events, signal);
    };

    test('connexion, vues, fermeture et départ', async () => {
      const consoleText = watchConsole();
      useFakeRoom(method === 'create' ? 'create' : 'joinById');
      const link = await open();
      room.onStateChange.mock.calls[0]?.[0]({ toJSON: () => PLAYING });
      room.onMessage.mock.calls[0]?.[1](privateView());
      room.onLeave.mock.calls[0]?.[0](1006);
      link.leave();
      expect(consoleText()).not.toContain(KEY);
      expect(consoleText()).not.toContain(NICKNAME);
    });

    test.each([522, 524, 525, 500])('erreur %i, avec le vrai SDK', async (code) => {
      const consoleText = watchConsole();
      vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ code }, { status: 500 })));
      await expect(open()).rejects.toBeInstanceOf(ConnectError);
      expect(consoleText()).not.toContain(KEY);
      expect(consoleText()).not.toContain(NICKNAME);
    });
  },
);

// Les tests suivants utilisent le vrai SDK. Seul fetch est remplacé.

test("le vrai SDK n'envoie la clé et le pseudo que dans le corps de la requête", async () => {
  const fetchMock = vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json({ code: 522, error: 'introuvable' }, { status: 522 })),
  );
  vi.stubGlobal('fetch', fetchMock);

  await expect(createGameConnector().join('K7M2QX', OPTIONS, events, signal)).rejects.toMatchObject(
    {
      failure: 'NOT_FOUND',
    },
  );

  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(url).toBe(`${window.location.origin}/colyseus/matchmake/joinById/K7M2QX`);
  expect(init?.method).toBe('POST');
  expect(init?.body).toBe(JSON.stringify(OPTIONS));
  const headers = JSON.stringify([...new Headers(init?.headers)]);
  expect(headers).not.toContain(KEY);
  expect(headers).not.toContain(NICKNAME);
});

/** Une requête sans réponse, qui échoue seulement quand son signal l'arrête. */
function stubPendingFetch() {
  const fetchMock = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

test('annuler arrête la requête', async () => {
  const fetchMock = stubPendingFetch();
  const controller = new AbortController();
  const creating = createGameConnector().create(OPTIONS, events, controller.signal);
  const result = expect(creating).rejects.toMatchObject({ failure: 'UNREACHABLE' });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

  controller.abort();
  await result;
});

test('une requête sans réponse est abandonnée après 10 secondes', async () => {
  vi.useFakeTimers();
  const fetchMock = stubPendingFetch();
  const creating = createGameConnector().create(OPTIONS, events, signal);
  const result = expect(creating).rejects.toMatchObject({ failure: 'UNREACHABLE' });
  const isAborted = () => fetchMock.mock.calls[0]?.[1]?.signal?.aborted;
  await vi.advanceTimersByTimeAsync(9999);
  expect(isAborted()).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(isAborted()).toBe(true);
  await result;
  expect(vi.getTimerCount()).toBe(0);
});
