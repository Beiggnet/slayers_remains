// @vitest-environment jsdom
import { Protocol } from '@colyseus/sdk';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createGameConnector, type RoomEvents } from './game-connector';
import { createGameSession, type GameSession } from './game-session';
import { createSeatStorage } from './seat-storage';

// Ouverture d'une connexion avec le vrai SDK. Seuls le réseau et l'horloge sont faux.

/** WebSocket du navigateur, dont le test décide des réponses. */
const sockets = vi.hoisted(() => {
  const sockets: InstanceType<typeof FakeWebSocket>[] = [];
  class FakeWebSocket {
    static readonly OPEN = 1;
    readyState = 0;
    binaryType = '';
    closeCount = 0;
    readonly sent: number[][] = [];
    onopen: ((event: unknown) => void) | null = null;
    onmessage: ((event: unknown) => void) | null = null;
    onclose: ((event: unknown) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;

    constructor(readonly url: string) {
      sockets.push(this);
    }

    send(data: Uint8Array): void {
      this.sent.push([...data]);
    }

    /** Sur une connexion muette, le navigateur ne signale la fermeture que bien plus tard. */
    close(): void {
      this.closeCount++;
      this.readyState = 2;
    }

    open(): void {
      this.readyState = 1;
      this.onopen?.({});
    }

    receive(bytes: number[]): void {
      this.onmessage?.({ data: new Uint8Array(bytes).buffer });
    }
  }
  // Avant l'import du SDK, qui retient cette classe au chargement.
  vi.stubGlobal('WebSocket', FakeWebSocket);
  return sockets;
});

const CODE = 'K7M2QX';
const OPTIONS = { seatKey: 'c0ffee00'.repeat(4), nickname: 'Zorglub_42', theme: 2 };
const LEAVE = [Protocol.LEAVE_ROOM];
/** Entrée acceptée : jeton « a », lecture d'état « none », sans description de l'état. */
const text = (value: string) => [value.length, ...new TextEncoder().encode(value)];
const JOINED = [Protocol.JOIN_ROOM, ...text('a'), ...text('none'), 0];

const fetchMock = vi.fn<typeof fetch>();
const socket = (index: number) => {
  const found = sockets[index];
  if (!found) throw new Error(`Connexion ${index} jamais ouverte`);
  return found;
};
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Le serveur réserve la place après `delayMs`. */
const reserve = (delayMs = 0) =>
  fetchMock.mockImplementation(async () => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return Response.json({ name: 'game', roomId: CODE, sessionId: 's', processId: 'p' });
  });

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  reserve();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each(['create', 'join'] as const)('connecteur, %s', (method) => {
  function open() {
    const events = {
      onGame: vi.fn<RoomEvents['onGame']>(),
      onPrivateView: vi.fn<RoomEvents['onPrivateView']>(),
      onClose: vi.fn<RoomEvents['onClose']>(),
    };
    const { signal } = new AbortController();
    const connector = createGameConnector();
    const opening =
      method === 'create'
        ? connector.create(OPTIONS, events, signal)
        : connector.join(CODE, OPTIONS, events, signal);
    const onOpen = vi.fn();
    const onFail = vi.fn();
    opening.then(onOpen, onFail);
    return { events, onOpen, onFail };
  }

  const expectUnreachable = (onFail: ReturnType<typeof vi.fn>) =>
    expect(onFail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'ConnectError', failure: 'UNREACHABLE' }),
    );

  test.each(['muet', 'ouvert, mais sans entrée'])(
    'un WebSocket %s est fermé après 10 secondes',
    async (kind) => {
      const { events, onOpen, onFail } = open();
      await wait(0);
      if (kind !== 'muet') socket(0).open();
      await wait(9999);
      expect(onFail).not.toHaveBeenCalled();
      expect(socket(0).closeCount).toBe(0);

      await wait(1);
      expectUnreachable(onFail);
      expect(socket(0).closeCount).toBe(1);
      expect(vi.getTimerCount()).toBe(0);

      // Pire cas : elle aboutit quand même, puis se ferme.
      socket(0).open();
      socket(0).receive(JOINED);
      await wait(60_000);
      socket(0).onclose?.({ code: 1006, reason: '' });
      await wait(60_000);
      expect(onOpen).not.toHaveBeenCalled();
      expect(onFail).toHaveBeenCalledOnce();
      expect(socket(0).sent).not.toContainEqual(LEAVE);
      expect(socket(0).sent).not.toContainEqual([Protocol.PING]);
      for (const event of Object.values(events)) expect(event).not.toHaveBeenCalled();
    },
  );

  test("une fermeture signalée aussitôt ne donne qu'un échec", async () => {
    const { onFail } = open();
    await wait(0);
    vi.spyOn(socket(0), 'close').mockImplementation(() => {
      socket(0).onerror?.({});
      socket(0).onclose?.({ code: 1006, reason: '' });
    });
    await wait(10_000);
    // Le SDK attend un instant de plus avant de considérer la connexion comme fermée.
    await wait(1);
    expectUnreachable(onFail);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('la limite couvre la requête et le WebSocket ensemble', async () => {
    reserve(9000);
    const { onFail } = open();
    await wait(9999);
    expect(sockets).toHaveLength(1);
    expect(onFail).not.toHaveBeenCalled();
    await wait(1);
    expectUnreachable(onFail);
    expect(socket(0).closeCount).toBe(1);
  });

  test("une ouverture lente mais réussie n'est pas coupée ensuite", async () => {
    const { events, onOpen, onFail } = open();
    await wait(9999);
    socket(0).open();
    socket(0).receive(JOINED);
    await wait(0);
    expect(onOpen).toHaveBeenCalledOnce();
    // Il ne reste que le contrôle de la connexion.
    expect(vi.getTimerCount()).toBe(1);
    await wait(4000);
    expect(socket(0).closeCount).toBe(0);
    expect(onFail).not.toHaveBeenCalled();
    expect(events.onClose).not.toHaveBeenCalled();
  });
});

describe('session', () => {
  const SAVED = { code: CODE, ...OPTIONS };
  const storage = createSeatStorage();
  let session: GameSession;
  beforeEach(() => {
    session = createGameSession(createGameConnector(), storage);
  });

  function resume(): void {
    storage.saveTab(SAVED);
    storage.saveBrowser(SAVED);
    session.resumeTab();
  }

  test('un retour muet est fermé, puis un autre essai part et aboutit', async () => {
    resume();
    await wait(10_000);
    expect(socket(0).closeCount).toBe(1);
    expect(session.getState()).toMatchObject({ status: 'CONNECTING', isRetrying: true });
    expect(sockets).toHaveLength(1);
    await wait(2000);
    expect(sockets).toHaveLength(2);
    socket(1).open();
    socket(1).receive(JOINED);
    await wait(0);

    // L'ancienne connexion se réveille, puis le serveur la remplace.
    const state = session.getState();
    socket(0).open();
    socket(0).receive(JOINED);
    socket(0).onclose?.({ code: 4100, reason: '' });
    await wait(0);
    expect(session.getState()).toBe(state);
    expect(socket(0).sent).not.toContainEqual(LEAVE);
    expect(socket(1).closeCount).toBe(0);

    // La nouvelle est bien celle de la session.
    session.leave();
    expect(socket(1).sent).toContainEqual(LEAVE);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("une création muette ramène à l'accueil, sans ouvrir de second salon", async () => {
    session.create('Zoé', 1);
    await wait(10_000);
    expect(session.getState()).toEqual({ status: 'HOME', notice: 'UNREACHABLE', canResume: false });
    expect(socket(0).closeCount).toBe(1);
    socket(0).open();
    socket(0).receive(JOINED);
    await wait(60_000);
    expect(session.getState()).toMatchObject({ status: 'HOME', notice: 'UNREACHABLE' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("départ pendant l'ouverture : quittée si elle aboutit à temps", async () => {
    resume();
    await wait(3000);
    session.leave();
    socket(0).open();
    socket(0).receive(JOINED);
    await wait(0);
    expect(socket(0).sent).toContainEqual(LEAVE);
    expect(session.getState()).toMatchObject({ status: 'HOME', notice: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  test("départ pendant l'ouverture : fermée sinon, sans nouvel essai", async () => {
    resume();
    await wait(3000);
    session.leave();
    const state = session.getState();
    await wait(7000);
    expect(socket(0).closeCount).toBe(1);
    await wait(60_000);
    expect(session.getState()).toBe(state);
    expect(sockets).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
