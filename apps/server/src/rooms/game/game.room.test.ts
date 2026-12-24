import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { CloseCode, ErrorCode, matchMaker, Protocol, Server } from '@colyseus/core';
import { Client, type Room } from '@colyseus/sdk';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Logger } from '@nestjs/common';
import {
  type Card,
  CARDS,
  GAME_ROOM,
  type GameResult,
  type GameView,
  PLAY_CARD,
  type PlayerSlot,
  type PlayerView,
  PRIVATE_VIEW,
  type PrivateView,
} from '@slayers-remains/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { GameRoom } from './game.room.js';

// Vrai serveur Colyseus sur un port libre, et vrais clients du SDK. Le temps de la partie n'avance
// que par wait() et tick(), jamais par l'attente du test.

/** Salon sans remplacement : vraie horloge, vrai hasard, vraie limite de messages. */
const REAL_ROOM = 'real-game';
/** Salon dont seul le temps est piloté : le hasard est celui de GameRoom. */
const TIMED_ROOM = 'timed-game';

/** Remplace randomInt de node:crypto quand `draw` est défini. */
const crypto = vi.hoisted(() => ({ draw: null as ((max: number) => number) | null }));

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: (max: number) => crypto.draw?.(max) ?? actual.randomInt(max) };
});

class TimedRoom extends GameRoom {
  /** Les échanges de test dépassent 20 messages par seconde. La limite est testée sur REAL_ROOM. */
  override maxMessagesPerSecond = Infinity;
  private time = 0;

  /** Laisse passer du temps sans que le salon ne le remarque encore. */
  wait(ms: number): void {
    this.time += ms;
  }

  /** Laisse passer du temps jusqu'au prochain battement. */
  tick(ms: number): void {
    this.wait(ms);
    this.update();
  }

  protected override now(): number {
    return this.time;
  }
}

class TestRoom extends TimedRoom {
  /** Provoque une erreur au prochain tirage. */
  isBroken = false;

  /** Tire toujours la première carte de la main. */
  protected override randomInt(): number {
    if (this.isBroken) {
      throw new Error('panne simulée');
    }
    return 0;
  }
}

let port = 0;
let gameServer: Server;
const openClients: TestClient[] = [];
const seatKeys: string[] = [];
const logs: string[] = [];
/** Cartes admises dans les journaux du test en cours. À ne remplir que pour une raison connue. */
const expectedLoggedCards: Card[] = [];

/** Client du SDK qui garde tout ce qu'il reçoit, dès l'ouverture de la connexion. */
class RecordingClient extends Client {
  readonly frames: Uint8Array[] = [];
  readonly httpBodies: string[] = [];
  readonly messages: { type: string | number; payload: unknown }[] = [];

  constructor() {
    super(`http://127.0.0.1:${port}`, {
      fetchFn: async (input: string | URL | Request, init?: RequestInit) => {
        const response = await fetch(input, init);
        this.httpBodies.push(await response.clone().text());
        return response;
      },
    });
  }

  protected override createRoom<T>(...args: Parameters<Client['createRoom']>): Room<unknown, T> {
    const room = super.createRoom<T>(...(args as [string]));
    room.reconnection.enabled = false;
    room.onMessage('*', (type, payload: unknown) => this.messages.push({ type, payload }));

    const connect = room.connect.bind(room);
    room.connect = (...connectArgs) => {
      connect(...connectArgs);
      const { events } = room.connection;
      const { onmessage } = events;
      events.onmessage = (event: { data: ArrayBuffer }) => {
        this.frames.push(new Uint8Array(event.data.slice(0)));
        onmessage?.(event);
      };
    };
    return room;
  }
}

class TestClient {
  private seenFrames = 0;
  private seenMessages = 0;

  constructor(
    readonly recorder: RecordingClient,
    readonly room: Room,
  ) {
    openClients.push(this);
  }

  get state(): GameView {
    return (this.room.state as { toJSON(): GameView }).toJSON();
  }

  get privateViews(): PrivateView[] {
    return this.recorder.messages.map(({ payload }) => payload as PrivateView);
  }

  play(round: number, card: Card): void {
    this.room.send(PLAY_CARD, { round, card });
  }

  /**
   * Aller-retour avec le serveur. Les messages gardent leur ordre : ensuite, le serveur a traité tout
   * ce que ce client a envoyé, et ce client a reçu tout ce qui lui était destiné.
   */
  sync(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Le serveur ne répond pas.')), 2_000);
      this.room.ping(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  /** Coupe la connexion sans départ volontaire. */
  drop(): void {
    this.room.connection.close();
  }

  /** Ce qui est arrivé depuis l'appel précédent, réponses aux pings exclues. */
  takeNews(): { shared: Uint8Array[]; views: PrivateView[] } {
    const frames = this.recorder.frames.slice(this.seenFrames);
    const messages = this.recorder.messages.slice(this.seenMessages);
    this.seenFrames = this.recorder.frames.length;
    this.seenMessages = this.recorder.messages.length;

    // Rien d'autre que l'état et la vue privée ne doit partir.
    const sharedCodes: number[] = [
      Protocol.JOIN_ROOM,
      Protocol.ROOM_STATE,
      Protocol.ROOM_STATE_PATCH,
    ];
    const codes = frames.map((frame) => frame[0] ?? -1);
    const allowed: number[] = [...sharedCodes, Protocol.ROOM_DATA, Protocol.PING];
    expect(codes.filter((code) => !allowed.includes(code))).toEqual([]);
    expect(messages.filter(({ type }) => type !== PRIVATE_VIEW)).toEqual([]);
    expect(codes.filter((code) => code === Protocol.ROOM_DATA)).toHaveLength(messages.length);

    return {
      shared: frames.filter((_, index) => sharedCodes.includes(codes[index] ?? -1)),
      views: messages.map(({ payload }) => payload as PrivateView),
    };
  }
}

/**
 * Cartes nommées en clair dans des octets ou du texte. Les lettres voisines comptent : REVEAL n'est
 * pas trouvé dans REVEALING.
 */
function cardsIn(...sources: (Uint8Array | string)[]): Card[] {
  const texts = sources.map((source) => Buffer.from(source).toString('latin1'));
  return CARDS.filter((card) =>
    texts.some((text) => new RegExp(`(?<![A-Z_])${card}(?![A-Z_])`).test(text)),
  );
}

function newSeatKey(): string {
  const seatKey = randomBytes(16).toString('hex');
  seatKeys.push(seatKey);
  return seatKey;
}

async function createGame(options: object = { seatKey: newSeatKey() }, roomName = GAME_ROOM) {
  const recorder = new RecordingClient();
  return new TestClient(recorder, await recorder.create(roomName, options));
}

async function joinGame(code: string, options: object = { seatKey: newSeatKey() }) {
  const recorder = new RecordingClient();
  return new TestClient(recorder, await recorder.joinById(code, options));
}

/** Essaie d'entrer et rend l'erreur reçue, avec tout ce que le client a vu passer. */
async function failToJoin(code: string, options: object) {
  const recorder = new RecordingClient();
  const error: unknown = await recorder.joinById(code, options).then(
    () => new Error("L'entrée aurait dû être refusée."),
    (reason: unknown) => reason,
  );
  return { error, recorder };
}

function serverRoom(code: string): TestRoom {
  return matchMaker.getLocalRoomById(code) as TestRoom;
}

/** Partie à deux, déjà commencée. `news()` attend que chacun ait tout reçu. */
async function startGame(roomName = GAME_ROOM) {
  const host = await createGame(undefined, roomName);
  const code = host.room.roomId;
  const guest = await joinGame(code);
  const settle = async () => {
    // L'hôte d'abord, puis l'invité, puis l'hôte : chacun voit l'effet des messages de l'autre.
    await host.sync();
    await guest.sync();
    await host.sync();
  };
  const news = async () => {
    await settle();
    return { host: host.takeNews(), guest: guest.takeNews() };
  };
  await news();
  const clients: Record<PlayerSlot, TestClient> = { PLAYER_1: host, PLAYER_2: guest };
  return { code, host, guest, clients, room: serverRoom(code), settle, news };
}

/** Joue des manches complètes, [carte de l'hôte, carte de l'invité], révélation comprise. */
async function playRounds(
  { host, guest, room, settle }: Awaited<ReturnType<typeof startGame>>,
  rounds: [Card, Card][],
): Promise<void> {
  for (const [round, [hostCard, guestCard]] of rounds.entries()) {
    host.play(round, hostCard);
    await settle();
    guest.play(round, guestCard);
    await settle();
    expect(host.state.revealedRound).toMatchObject({
      PLAYER_1: { card: hostCard },
      PLAYER_2: { card: guestCard },
    });
    room.tick(4_000);
    await settle();
  }
}

function player(view: Partial<PlayerView>): PlayerView {
  return {
    score: 0,
    isConnected: true,
    absenceSecondsLeft: 75,
    hasPlayed: false,
    mustPlay: false,
    ...view,
  };
}

function without(...cards: Card[]): Card[] {
  return CARDS.filter((card) => !cards.includes(card));
}

function eventually(assertion: () => void): Promise<void> {
  return vi.waitFor(assertion, { timeout: 3_000, interval: 5 });
}

beforeAll(async () => {
  const httpServer = createServer();
  gameServer = new Server({
    greet: false,
    gracefullyShutdown: false,
    transport: new WebSocketTransport({ server: httpServer }),
  });
  gameServer.define(GAME_ROOM, TestRoom);
  gameServer.define(REAL_ROOM, GameRoom);
  gameServer.define(TIMED_ROOM, TimedRoom);
  await gameServer.listen(0, '127.0.0.1');
  port = (httpServer.address() as AddressInfo).port;
});

afterAll(async () => {
  await gameServer.gracefullyShutdown(false);
});

beforeEach(() => {
  // inspect montre le contenu des objets et des exceptions, que String() cacherait.
  const show = (part: unknown) =>
    typeof part === 'string' ? part : inspect(part, { depth: 6, maxStringLength: null });
  const record = (...parts: unknown[]) => void logs.push(parts.map(show).join(' '));
  for (const method of ['debug', 'log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(record);
  }
  Logger.overrideLogger({ log: record, warn: record, error: record });
});

afterEach(async () => {
  const codes = openClients.map(({ room }) => room.roomId);
  openClients.forEach(({ room }) => room.connection.isOpen && room.connection.close());
  // Un salon vide se ferme tout seul.
  await eventually(() =>
    codes.forEach((code) => expect(matchMaker.getLocalRoomById(code)).toBeUndefined()),
  );

  // Pour tous les tests : les journaux ne contiennent aucune clé, ni aucune carte en dehors de
  // l'exception que le test a déclarée dans expectedLoggedCards.
  const allLogs = logs.join('\n');
  expect(cardsIn(allLogs)).toEqual(expectedLoggedCards);
  expect(seatKeys.filter((seatKey) => allLogs.includes(seatKey))).toEqual([]);

  openClients.length = 0;
  seatKeys.length = 0;
  logs.length = 0;
  expectedLoggedCards.length = 0;
  crypto.draw = null;
  vi.restoreAllMocks();
});

describe('entrer dans une partie', () => {
  test("le créateur attend, puis l'invité entre avec le code et la partie commence", async () => {
    const host = await createGame();
    const code = host.room.roomId;
    await host.sync();

    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(host.state).toMatchObject({ phase: 'WAITING', secondsLeft: 0, rounds: [] });

    const guest = await joinGame(code);
    await guest.sync();
    await host.sync();

    const expected = {
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { PLAYER_1: player({ mustPlay: true }), PLAYER_2: player({ mustPlay: true }) },
      rounds: [],
    };
    expect(host.state).toStrictEqual(expected);
    expect(guest.state).toStrictEqual(expected);

    const view = { hand: [...CARDS], playedCard: null, opponentCard: null, hasBoost: false };
    expect(host.privateViews).toStrictEqual([{ ...view, slot: 'PLAYER_1' }]);
    expect(guest.privateViews).toStrictEqual([{ ...view, slot: 'PLAYER_2' }]);
  });

  test("les options en trop sont ignorées : le client ne choisit ni sa place ni l'horloge", async () => {
    const extra = { slot: 'PLAYER_2', roomId: 'AAAAAA', time: 1e9, isBroken: true };
    const host = await createGame({ ...extra, seatKey: newSeatKey() });
    const guest = await joinGame(host.room.roomId, {
      ...extra,
      slot: 'PLAYER_1',
      seatKey: newSeatKey(),
    });
    await guest.sync();

    expect(host.room.roomId).not.toBe('AAAAAA');
    expect(host.privateViews[0]?.slot).toBe('PLAYER_1');
    expect(guest.privateViews[0]?.slot).toBe('PLAYER_2');
    expect(guest.state.secondsLeft).toBe(45);
  });

  test.each([
    ['absente', {}],
    ['vide', { seatKey: '' }],
    ['null', { seatKey: null }],
    ['trop courte', { seatKey: 'a'.repeat(31) }],
    ['trop longue', { seatKey: 'a'.repeat(33) }],
    ['très longue', { seatKey: 'a'.repeat(50_000) }],
    ['non hexadécimale', { seatKey: 'g'.repeat(32) }],
    ['suivie d’un saut de ligne', { seatKey: `${'a'.repeat(32)}\n` }],
    ['nombre', { seatKey: 1234567890 }],
    ['tableau', { seatKey: ['a'.repeat(32)] }],
    ['objet', { seatKey: { length: 32 } }],
  ])('clé refusée à la création et à l’arrivée : %s', async (_, options) => {
    await expect(createGame(options)).rejects.toMatchObject({ code: ErrorCode.AUTH_FAILED });

    const host = await createGame();
    const { error } = await failToJoin(host.room.roomId, options);
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });

    // La seconde place est toujours libre.
    const guest = await joinGame(host.room.roomId);
    await guest.sync();
    expect(guest.privateViews[0]?.slot).toBe('PLAYER_2');
  });

  test('une clé déjà prise est refusée et ne prend pas la seconde place', async () => {
    const seatKey = newSeatKey();
    const host = await createGame({ seatKey });
    const { error, recorder } = await failToJoin(host.room.roomId, { seatKey });
    await host.sync();

    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    expect(recorder.messages).toEqual([]);
    expect(host.state.phase).toBe('WAITING');

    const guest = await joinGame(host.room.roomId);
    await guest.sync();
    expect(guest.state.phase).toBe('PLAYING');
  });

  test('le refus est le même pour une clé mal formée, déjà prise ou en trop', async () => {
    const seatKey = newSeatKey();
    const code = (await createGame({ seatKey })).room.roomId;
    const malformed = await failToJoin(code, { seatKey: 'abc' });
    const taken = await failToJoin(code, { seatKey });
    await joinGame(code);
    const third = await failToJoin(code, { seatKey: newSeatKey() });

    for (const { error, recorder } of [malformed, taken, third]) {
      expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
      expect(recorder.frames).toEqual(malformed.recorder.frames);
    }
  });

  test('un code déjà pris par une partie en cours est remplacé', async () => {
    crypto.draw = () => 0;
    const first = await createGame(undefined, REAL_ROOM);
    // La seconde création tire AAAAAA, puis BBBBBB.
    let draws = 0;
    crypto.draw = () => (draws++ < 6 ? 0 : 1);
    const second = await createGame(undefined, REAL_ROOM);
    expect([first.room.roomId, second.room.roomId]).toEqual(['AAAAAA', 'BBBBBB']);

    const guest = await joinGame('AAAAAA');
    await guest.sync();
    await first.sync();
    await second.sync();
    expect(first.state.phase).toBe('PLAYING');
    expect(second.state.phase).toBe('WAITING');
    expect(second.privateViews.map(({ slot }) => slot)).toEqual(['PLAYER_1']);
  });

  test.each(['AAAAAA', 'aaaaaa', 'A', 'constructor', '__proto__', 'game', 'A'.repeat(999)])(
    'code inconnu ou mal formé : %s',
    async (code) => {
      await createGame();
      const { error, recorder } = await failToJoin(code, { seatKey: newSeatKey() });
      expect(error).toMatchObject({ code: ErrorCode.MATCHMAKE_INVALID_ROOM_ID });
      expect(recorder.frames).toEqual([]);
    },
  );

  test.each([
    ['les deux joueurs présents', false],
    ['un joueur absent', true],
  ])('un troisième joueur est refusé sans rien recevoir, %s', async (_, isHostAbsent) => {
    const { code, host, guest, news } = await startGame();
    host.play(0, 'DOUBLE');
    await news();
    if (isHostAbsent) {
      host.drop();
      await eventually(() => expect(guest.state.players.PLAYER_1.isConnected).toBe(false));
    }
    const before = guest.state;

    const { error, recorder } = await failToJoin(code, { seatKey: newSeatKey() });
    await guest.sync();

    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    expect(recorder.frames.map((frame) => frame[0])).toEqual([Protocol.ERROR]);
    expect(recorder.messages).toEqual([]);
    expect(guest.state).toStrictEqual(before);
  });

  test("la partie n'est trouvable que par son code", async () => {
    const host = await createGame();
    const code = host.room.roomId;
    const stranger = new RecordingClient();
    const seatKey = newSeatKey();

    await expect(stranger.join(GAME_ROOM, { seatKey })).rejects.toMatchObject({
      code: ErrorCode.MATCHMAKE_INVALID_CRITERIA,
    });
    const other = new TestClient(stranger, await stranger.joinOrCreate(GAME_ROOM, { seatKey }));
    expect(other.room.roomId).not.toBe(code);

    expect(await matchMaker.query({ private: false })).toEqual([]);
    const requests: [string, string][] = [
      ['GET', '/'],
      ['GET', '/matchmake'],
      ['GET', '/matchmake/game'],
      ['GET', `/matchmake/joinById/${code}`],
      ['POST', '/matchmake/query/game'],
      ['POST', '/matchmake/getAvailableRooms/game'],
      ['POST', '/matchmake/findOneRoomAvailable/game'],
      ['POST', '/matchmake/getLocalRoomById/game'],
      ['POST', '/matchmake/join/game'],
    ];
    for (const [method, path] of requests) {
      const body = method === 'POST' ? JSON.stringify({ seatKey }) : null;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        body,
        headers: { 'content-type': 'application/json' },
      });
      expect((await response.text()).replaceAll(path, ''), path).not.toContain(code);
    }
  });

  test('la réponse HTTP ne donne que la réservation, sans la clé', async () => {
    const { host, guest } = await startGame();
    for (const { recorder } of [host, guest]) {
      expect(recorder.httpBodies).toHaveLength(1);
      const body = JSON.parse(recorder.httpBodies[0] ?? '') as object;
      expect(Object.keys(body).sort()).toEqual(['name', 'processId', 'roomId', 'sessionId']);
    }
  });
});

describe('anti-triche sur les octets reçus', () => {
  test('une carte est invisible avant la révélation et après avoir été recachée', async () => {
    const { host, guest, room, news } = await startGame();
    const inHand: PrivateView = {
      slot: 'PLAYER_1',
      hand: [],
      playedCard: null,
      opponentCard: null,
      hasBoost: false,
    };

    // Manche 1 : la carte posée ne se voit que chez son joueur.
    host.play(0, 'CANCEL');
    let received = await news();
    expect(cardsIn(...received.guest.shared)).toEqual([]);
    expect(cardsIn(...received.host.shared)).toEqual([]);
    expect(received.guest.views).toEqual([]);
    expect(received.host.views).toStrictEqual([
      { ...inHand, hand: without('CANCEL'), playedCard: 'CANCEL' },
    ]);
    expect(guest.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { PLAYER_1: player({ hasPlayed: true }), PLAYER_2: player({ mustPlay: true }) },
      rounds: [],
    });

    // La révélation prouve aussi que le détecteur trouve un nom envoyé.
    guest.play(0, 'DOUBLE');
    received = await news();
    expect(cardsIn(...received.host.shared)).toEqual(['DOUBLE', 'CANCEL']);
    expect(cardsIn(...received.guest.shared)).toEqual(['DOUBLE', 'CANCEL']);

    room.tick(4_000);
    received = await news();
    expect(cardsIn(...received.host.shared)).toEqual(['CANCEL']);
    expect(cardsIn(...received.guest.shared)).toEqual(['CANCEL']);
    expect(guest.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: {
        PLAYER_1: player({ score: 1, mustPlay: true }),
        PLAYER_2: player({ mustPlay: true }),
      },
      rounds: [{ PLAYER_1: 'CANCEL', PLAYER_2: 'HIDDEN' }],
    });

    // Manche 2 : DOUBLE n'est plus dans la main de l'invité, donc aucun octet ne doit le nommer.
    const guestFrames = guest.recorder.frames;
    const beforePlay = guestFrames.length;
    host.play(1, 'DOUBLE');
    received = await news();
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(true);
    expect(cardsIn(...guestFrames.slice(beforePlay))).toEqual([]);
    expect(cardsIn(...received.host.shared)).toEqual([]);

    const beforeReveal = guestFrames.length;
    guest.play(1, 'CANCEL');
    await news();
    expect(cardsIn(...guestFrames.slice(beforeReveal))).toContain('DOUBLE');
    expect(guest.state.revealedRound).toStrictEqual({
      PLAYER_1: { card: 'DOUBLE', finalValue: 4 },
      PLAYER_2: { card: 'CANCEL', finalValue: 5 },
    });

    // Recachée : DOUBLE ne revient dans aucun octet, ni chez l'un ni chez l'autre.
    const afterReveal = [host, guest].map(({ recorder }) => recorder.frames.length);
    room.tick(4_000);
    await news();
    host.play(2, 'BOOST');
    guest.play(2, 'BOOST');
    await news();
    room.tick(4_000);
    await news();
    [host, guest].forEach(({ recorder, state }, index) => {
      expect(cardsIn(...recorder.frames.slice(afterReveal[index]))).not.toContain('DOUBLE');
      expect(state.rounds).toStrictEqual([
        { PLAYER_1: 'CANCEL', PLAYER_2: 'HIDDEN' },
        { PLAYER_1: 'HIDDEN', PLAYER_2: 'CANCEL' },
        { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' },
      ]);
    });
  });

  test("l'invité pose en premier : l'hôte sait seulement qu'il a joué", async () => {
    const { host, guest, news } = await startGame();
    guest.play(0, 'DOUBLE');
    const received = await news();

    expect(received.host.views).toEqual([]);
    expect(cardsIn(...received.host.shared)).toEqual([]);
    expect(host.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { PLAYER_1: player({ mustPlay: true }), PLAYER_2: player({ hasPlayed: true }) },
      rounds: [],
    });
  });

  test("un +2 n'est pas annoncé à l'adversaire quand la carte est posée", async () => {
    const game = await startGame();
    const { host, guest, news } = game;
    await playRounds(game, [['BOOST', 'BOOST']]);
    await news();
    guest.play(1, 'DOUBLE');
    const received = await news();

    expect(received.host.views).toEqual([]);
    expect(host.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { PLAYER_1: player({ mustPlay: true }), PLAYER_2: player({ hasPlayed: true }) },
      rounds: [{ PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' }],
    });
  });

  test.each<{ viewerSlot: PlayerSlot; otherSlot: PlayerSlot }>([
    { viewerSlot: 'PLAYER_1', otherSlot: 'PLAYER_2' },
    { viewerSlot: 'PLAYER_2', otherSlot: 'PLAYER_1' },
  ])(
    'REVEAL montre la carte verrouillée au seul $viewerSlot, sans son +2',
    async ({ viewerSlot, otherSlot }) => {
      const { host, guest, room, news } = await startGame();
      const [viewer, other] = viewerSlot === 'PLAYER_1' ? [host, guest] : [guest, host];
      /** Ce que chacun a reçu depuis l'appel précédent. */
      const step = async () => {
        const received = await news();
        return viewerSlot === 'PLAYER_1'
          ? { viewerNews: received.host, otherNews: received.guest }
          : { viewerNews: received.guest, otherNews: received.host };
      };
      const viewerView = {
        slot: viewerSlot,
        hand: without('REVEAL'),
        playedCard: null,
        opponentCard: null,
        hasBoost: false,
      };
      const otherView = { ...viewerView, slot: otherSlot, hand: without('BOOST') };

      viewer.play(0, 'REVEAL');
      other.play(0, 'BOOST');
      await step();
      room.tick(4_000);
      let { viewerNews, otherNews } = await step();
      // Le +2 n'est annoncé qu'à son propriétaire.
      expect(viewerNews.views).toEqual([]);
      expect(otherNews.views).toStrictEqual([{ ...otherView, hasBoost: true }]);
      expect(viewer.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: {
          [viewerSlot]: player({}),
          [otherSlot]: player({ score: 1, mustPlay: true }),
        },
        rounds: [{ [viewerSlot]: 'HIDDEN', [otherSlot]: 'BOOST' }],
      });

      // Celui qui verra la carte ne peut pas jouer en premier.
      viewer.play(1, 'CANCEL');
      ({ viewerNews, otherNews } = await step());
      expect([viewerNews, otherNews]).toEqual([
        { shared: [], views: [] },
        { shared: [], views: [] },
      ]);

      other.play(1, 'DOUBLE');
      ({ viewerNews, otherNews } = await step());
      expect(viewerNews.views).toStrictEqual([{ ...viewerView, opponentCard: 'DOUBLE' }]);
      expect(otherNews.views).toStrictEqual([
        { ...otherView, hand: without('BOOST', 'DOUBLE'), playedCard: 'DOUBLE' },
      ]);
      expect(cardsIn(...viewerNews.shared, ...otherNews.shared)).toEqual([]);
      expect(viewer.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: {
          [viewerSlot]: player({ mustPlay: true }),
          [otherSlot]: player({ score: 1, hasPlayed: true }),
        },
        rounds: [{ [viewerSlot]: 'HIDDEN', [otherSlot]: 'BOOST' }],
      });

      // Le +2 ne se voit qu'à la révélation.
      viewer.play(1, 'CANCEL');
      ({ viewerNews } = await step());
      expect(viewer.state.revealedRound).toStrictEqual({
        [viewerSlot]: { card: 'CANCEL', finalValue: 5 },
        [otherSlot]: { card: 'DOUBLE', finalValue: 6 },
      });
      expect(viewerNews.views).toStrictEqual([
        { ...viewerView, hand: without('REVEAL', 'CANCEL') },
      ]);

      room.tick(4_000);
      ({ viewerNews } = await step());
      expect(cardsIn(...viewerNews.shared)).toEqual(['DOUBLE']);
      expect(viewer.privateViews.some(({ hasBoost }) => hasBoost)).toBe(false);
      expect(other.privateViews.some(({ opponentCard }) => opponentCard !== null)).toBe(false);
      expect(other.privateViews.every(({ slot }) => slot === otherSlot)).toBe(true);
    },
  );

  test("aucun joueur ne reçoit la clé de l'autre, ni la sienne", async () => {
    const { host, guest, room, settle } = await startGame();
    host.play(0, 'DOUBLE');
    guest.play(0, 'BOOST');
    await settle();
    room.tick(4_000);
    await settle();

    expect(seatKeys).toHaveLength(2);
    for (const { recorder } of [host, guest]) {
      const bytes = Buffer.concat(recorder.frames);
      for (const seatKey of seatKeys) {
        expect(bytes.includes(seatKey)).toBe(false);
        expect(bytes.includes(Buffer.from(seatKey, 'hex'))).toBe(false);
        expect(recorder.httpBodies.join()).not.toContain(seatKey);
      }
    }
  });

  test("l'état complet envoyé en cours de partie ne contient aucune carte cachée", async () => {
    const host = await createGame();
    const code = host.room.roomId;
    const room = serverRoom(code);

    // Client modifié : il réserve sa place, se connecte, mais ne confirme pas son entrée.
    const reservation = (await fetch(`http://127.0.0.1:${port}/matchmake/joinById/${code}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seatKey: newSeatKey() }),
    }).then((response) => response.json())) as { processId: string; sessionId: string };
    const { processId, sessionId } = reservation;
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/${processId}/${code}?sessionId=${sessionId}`,
    );
    socket.binaryType = 'arraybuffer';
    const frames: Uint8Array[] = [];
    socket.onmessage = ({ data }) => void frames.push(new Uint8Array(data as ArrayBuffer));
    await eventually(() => expect(frames.map(([code]) => code)).toEqual([Protocol.JOIN_ROOM]));

    // Manche 1 : DOUBLE bat REMOVAL, tirée au hasard. Manche 2 : CANCEL est posée, pas révélée.
    host.play(0, 'DOUBLE');
    await host.sync();
    room.tick(45_000);
    await host.sync();
    expect(host.state.revealedRound?.PLAYER_2.card).toBe('REMOVAL');
    room.tick(4_000);
    host.play(1, 'CANCEL');
    await host.sync();
    expect(frames).toHaveLength(1);

    socket.send(new Uint8Array([Protocol.JOIN_ROOM]));
    await eventually(() => expect(frames).toHaveLength(3));
    const [, fullState, queuedView] = frames;
    expect(fullState?.[0]).toBe(Protocol.ROOM_STATE);
    expect(cardsIn(fullState ?? '')).toEqual(['DOUBLE']);
    // Une seule vue privée en attente, celle de l'arrivée : la main complète.
    expect(queuedView?.[0]).toBe(Protocol.ROOM_DATA);
    expect(cardsIn(queuedView ?? '')).toEqual(CARDS);

    // La vue à jour suit au battement suivant : sa main n'a plus REMOVAL.
    room.tick(1_000);
    await eventually(() => expect(frames).toHaveLength(5));
    expect(frames.slice(3).map(([code]) => code)).toEqual([
      Protocol.ROOM_STATE_PATCH,
      Protocol.ROOM_DATA,
    ]);
    expect(cardsIn(frames[4] ?? '')).toEqual(without('REMOVAL'));
    socket.close();
  });
});

describe('messages reçus', () => {
  test('les messages mal formés, en trop ou inconnus ne changent rien et restent sans réponse', async () => {
    const { host, guest, news } = await startGame();
    const badMessages: unknown[] = [
      undefined,
      null,
      'DOUBLE',
      [0, 'DOUBLE'],
      {},
      { round: 0 },
      { round: '0', card: 'DOUBLE' },
      { round: 0.5, card: 'DOUBLE' },
      { round: 1, card: 'DOUBLE' },
      { round: -1, card: 'DOUBLE' },
      { round: 0, card: 'constructor' },
      { round: 0, card: '__proto__' },
      { round: 0, card: 4 },
      { round: 0, card: 'DOUBLE', finalValue: 99 },
      { round: 0, card: 'DOUBLE', slot: 'PLAYER_2' },
    ];
    badMessages.forEach((message) => host.room.send(PLAY_CARD, message));
    for (const type of ['constructor', '__proto__', 'toString', '*', PRIVATE_VIEW, 'state', 42]) {
      host.room.send(type, { round: 0, card: 'DOUBLE' });
    }
    host.room.sendBytes(PLAY_CARD, new Uint8Array([1, 2, 3]));
    host.room.connection.send(new Uint8Array([99, 1, 2]));
    host.room.connection.send(new Uint8Array(0));

    const nothing = { shared: [], views: [] };
    expect(await news()).toEqual({ host: nothing, guest: nothing });
    expect(guest.state.players.PLAYER_1).toStrictEqual(player({ mustPlay: true }));

    // La connexion est intacte et une carte valide passe encore.
    host.play(0, 'DOUBLE');
    await news();
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(true);
  });

  test('une réponse demandée ne dit pas si la carte est refusée', async () => {
    const { host, settle, guest } = await startGame();
    const ask = (round: number, card: string): Promise<unknown> =>
      host.room.request(PLAY_CARD, { round, card });

    expect(await ask(5, 'DOUBLE')).toBeUndefined();
    expect(await ask(0, 'JOKER')).toBeUndefined();
    expect(await ask(0, 'DOUBLE')).toBeUndefined();
    expect(await ask(0, 'BOOST')).toBeUndefined();
    await settle();
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(true);
  });

  test('une seconde pose, une carte déjà jouée ou une pose hors phase sont ignorées', async () => {
    const host = await createGame();
    host.play(0, 'DOUBLE');
    await host.sync();
    expect(host.state.phase).toBe('WAITING');
    expect(host.privateViews).toHaveLength(1);

    const guest = await joinGame(host.room.roomId);
    const room = serverRoom(host.room.roomId);
    const settle = async () => {
      await host.sync();
      await guest.sync();
      await host.sync();
    };
    await settle();
    expect(host.state.players.PLAYER_1.hasPlayed).toBe(false);

    host.play(0, 'CANCEL');
    host.play(0, 'BEATER');
    await settle();
    guest.play(0, 'DOUBLE');
    await settle();
    expect(guest.state.revealedRound?.PLAYER_1.card).toBe('CANCEL');

    // Pendant la révélation, pour cette manche ou la suivante.
    host.play(0, 'BEATER');
    host.play(1, 'BEATER');
    await settle();
    room.tick(4_000);
    await settle();
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(false);

    // CANCEL a déjà été jouée.
    host.play(1, 'CANCEL');
    await settle();
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(false);
    expect(host.privateViews.at(-1)?.hand).toEqual(without('CANCEL'));
  });

  test.each<[string, (client: TestClient) => void]>([
    // Type « x », puis un texte annoncé de 65 535 caractères mais absent.
    [
      'illisible',
      ({ room }) =>
        room.connection.send(new Uint8Array([Protocol.ROOM_DATA, 0xa1, 0x78, 0xda, 0xff, 0xff])),
    ],
    ['trop lourd', ({ room }) => room.send(PLAY_CARD, { round: 0, card: 'A'.repeat(5_000) })],
  ])('un message %s coupe son auteur, sans arrêter la partie', async (_, sendBadMessage) => {
    const { host, guest, room } = await startGame();
    sendBadMessage(host);

    await eventually(() => expect(guest.state.players.PLAYER_1.isConnected).toBe(false));
    room.tick(2_000);
    await guest.sync();
    expect(guest.state.players.PLAYER_1.absenceSecondsLeft).toBe(73);
  });

  test.each<[string, (client: TestClient) => Promise<void>, boolean]>([
    [
      "simple : l'auteur est coupé",
      async ({ room }) => {
        const closed = new Promise((resolve) => room.onLeave(resolve));
        room.send(PLAY_CARD, { round: 0, card: 'DOUBLE' });
        expect(await closed).toBe(CloseCode.WITH_ERROR);
      },
      false,
    ],
    [
      "avec demande de réponse : l'auteur reçoit une erreur",
      ({ room }) => expect(room.request(PLAY_CARD, { round: 0, card: 'DOUBLE' })).rejects.toThrow(),
      true,
    ],
  ])('un octet en trop après une carte valide, message %s', async (_, sendCard, isConnected) => {
    // Seule exception : msgpackr cite le message illisible dans son erreur, que Colyseus journalise.
    // Le journal du serveur contient alors la carte que l'auteur vient d'envoyer, jamais une autre.
    expectedLoggedCards.push('DOUBLE');
    const { host, guest } = await startGame();
    const { connection } = host.room;
    const send = connection.send.bind(connection);
    connection.send = (data) => send(Uint8Array.from([...data, 1]));
    await sendCard(host);
    connection.send = send;
    await eventually(() => expect(guest.state.players.PLAYER_1.isConnected).toBe(isConnected));
    await guest.sync();

    const { shared, views } = guest.takeNews();
    expect(views).toEqual([]);
    expect(shared).toHaveLength(isConnected ? 0 : 1);
    expect(cardsIn(...shared)).toEqual([]);
    expect(guest.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: {
        PLAYER_1: player({ isConnected, mustPlay: true }),
        PLAYER_2: player({ mustPlay: true }),
      },
      rounds: [],
    });
  });

  test('une rafale de messages coupe son auteur et ne joue que la première carte', async () => {
    const host = await createGame(undefined, REAL_ROOM);
    const guest = await joinGame(host.room.roomId);
    await guest.sync();
    const closeCode = new Promise<number>((resolve) => host.room.onLeave(resolve));

    for (let index = 0; index < 40; index++) {
      host.play(0, index === 0 ? 'DOUBLE' : 'BOOST');
    }

    expect(await closeCode).toBe(CloseCode.WITH_ERROR);
    await eventually(() =>
      expect(guest.state.players.PLAYER_1).toMatchObject({ isConnected: false, hasPlayed: true }),
    );
    guest.play(0, 'CANCEL');
    await guest.sync();
    expect(guest.state.revealedRound?.PLAYER_1.card).toBe('DOUBLE');
  });
});

describe('temps', () => {
  test('une carte arrivée trop tard est refusée : celle tirée au hasard est déjà posée', async () => {
    const { host, guest, room, settle } = await startGame();
    room.wait(45_000);
    host.play(0, 'DOUBLE');
    await settle();

    // Publié sans attendre le battement, même si la carte est refusée.
    expect(guest.state).toMatchObject({
      phase: 'REVEALING',
      secondsLeft: 4,
      revealedRound: { PLAYER_1: { card: 'REMOVAL' }, PLAYER_2: { card: 'REMOVAL' } },
    });
    expect(host.privateViews.at(-1)?.hand).toContain('DOUBLE');
  });

  test('une carte arrivée juste avant la fin est acceptée', async () => {
    const { host, guest, room, settle } = await startGame();
    room.wait(44_999);
    host.play(0, 'DOUBLE');
    await settle();

    expect(guest.state).toMatchObject({ phase: 'PLAYING', secondsLeft: 1 });
    expect(guest.state.players.PLAYER_1.hasPlayed).toBe(true);
  });

  test("le temps passe avant une arrivée refusée, qui publie quand même l'état", async () => {
    const { code, guest, room } = await startGame();
    room.wait(45_000);
    await failToJoin(code, { seatKey: newSeatKey() });
    await guest.sync();
    expect(guest.state.phase).toBe('REVEALING');
  });

  test('le temps passe avant une déconnexion', async () => {
    const { host, guest, room } = await startGame();
    room.wait(45_000);
    host.drop();
    await eventually(() => expect(guest.state.players.PLAYER_1.isConnected).toBe(false));
    // La manche était finie avant la coupure : rien n'est retiré du temps d'absence.
    expect(guest.state.phase).toBe('REVEALING');
    expect(guest.state.players.PLAYER_1.absenceSecondsLeft).toBe(75);
  });

  test('le temps passe avant un départ', async () => {
    const { host, guest, room } = await startGame();
    room.wait(49_000);
    await host.room.leave();
    await guest.sync();
    expect(guest.state).toMatchObject({
      phase: 'FINISHED',
      rounds: [{ PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' }],
      result: { winner: 'PLAYER_2', reason: 'FORFEIT' },
    });
  });

  test('la carte tirée au hasard vient de randomInt de node:crypto', async () => {
    const { host, room, settle } = await startGame(TIMED_ROOM);
    const maxValues: number[] = [];
    crypto.draw = (max) => {
      maxValues.push(max);
      return max - 1;
    };
    room.tick(45_000);
    await settle();

    expect(maxValues).toEqual([7, 7]);
    expect(host.state.revealedRound).toMatchObject({
      PLAYER_1: { card: 'BEATER' },
      PLAYER_2: { card: 'BEATER' },
    });
  });

  test('le vrai salon avance tout seul, chaque seconde', async () => {
    const host = await createGame(undefined, REAL_ROOM);
    const guest = await joinGame(host.room.roomId);
    await guest.sync();
    expect(guest.state.secondsLeft).toBe(45);
    // Pas de valeur exacte : selon l'instant du battement, l'arrondi peut sauter une seconde.
    await eventually(() => expect(guest.state.secondsLeft).toBeLessThan(45));
    expect(guest.state.secondsLeft).toBeGreaterThan(40);
  });
});

describe('fin de partie et erreurs', () => {
  describe.each<{ absent: PlayerSlot; winner: PlayerSlot }>([
    { absent: 'PLAYER_1', winner: 'PLAYER_2' },
    { absent: 'PLAYER_2', winner: 'PLAYER_1' },
  ])('$absent s’en va après avoir posé une carte', ({ absent, winner }) => {
    test('un départ volontaire fait perdre aussitôt', async () => {
      const { code, clients, news } = await startGame();
      const opponent = clients[winner];
      clients[absent].play(0, 'DOUBLE');
      await news();
      expect(await clients[absent].room.leave()).toBe(CloseCode.CONSENTED);
      await opponent.sync();

      expect(opponent.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: { PLAYER_1: player({}), PLAYER_2: player({}) },
        rounds: [],
        result: { winner, reason: 'FORFEIT' },
      });
      // La carte posée n'est jamais révélée.
      const { shared, views } = opponent.takeNews();
      expect(cardsIn(...shared)).toEqual([]);
      expect(views).toEqual([]);

      await opponent.room.leave();
      await eventually(() => expect(matchMaker.getLocalRoomById(code)).toBeUndefined());
    });

    test('une déconnexion met le jeu en pause, puis fait perdre après 75 secondes', async () => {
      const { clients, room, news } = await startGame();
      const opponent = clients[winner];
      clients[absent].play(0, 'DOUBLE');
      await news();
      clients[absent].drop();
      await eventually(() => expect(opponent.state.players[absent].isConnected).toBe(false));

      room.tick(74_000);
      await opponent.sync();
      expect(opponent.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: {
          [absent]: player({ isConnected: false, absenceSecondsLeft: 1, hasPlayed: true }),
          [winner]: player({ mustPlay: true }),
        },
        rounds: [],
      });

      room.tick(1_000);
      await opponent.sync();
      expect(opponent.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: {
          [absent]: player({ isConnected: false, absenceSecondsLeft: 0 }),
          [winner]: player({}),
        },
        rounds: [],
        result: { winner, reason: 'DISCONNECTION' },
      });
      const { shared, views } = opponent.takeNews();
      expect(cardsIn(...shared)).toEqual([]);
      expect(views).toEqual([]);
    });
  });

  test('un créateur parti pendant une arrivée est absent, et non un adversaire fantôme', async () => {
    const host = await createGame();
    const code = host.room.roomId;
    // La place réservée garde le salon ouvert pendant le départ du créateur.
    const recorder = new RecordingClient();
    const reservation = await recorder.http.post(`/matchmake/joinById/${code}`, {
      body: { seatKey: newSeatKey() },
    });
    await host.room.leave();
    const guest = new TestClient(
      recorder,
      await recorder.consumeSeatReservation(
        reservation.data as Parameters<Client['consumeSeatReservation']>[0],
      ),
    );
    await guest.sync();
    expect(guest.state.players.PLAYER_1.isConnected).toBe(false);
  });

  test('une partie complète se joue jusqu’au bout', async () => {
    const game = await startGame();
    const { host, guest, settle } = game;
    await playRounds(game, [
      ['REMOVAL', 'REMOVAL'],
      ['REVEAL', 'REVEAL'],
      ['REVERSE', 'REVERSE'],
      ['BEATER', 'BEATER'],
      ['CANCEL', 'DOUBLE'],
      ['BOOST', 'CANCEL'],
      ['DOUBLE', 'BOOST'],
    ]);

    const hidden = { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' };
    const expected = {
      phase: 'FINISHED',
      secondsLeft: 0,
      players: { PLAYER_1: player({ score: 2 }), PLAYER_2: player({ score: 1 }) },
      rounds: [
        hidden,
        hidden,
        hidden,
        hidden,
        { PLAYER_1: 'CANCEL', PLAYER_2: 'HIDDEN' },
        { PLAYER_1: 'BOOST', PLAYER_2: 'HIDDEN' },
        { PLAYER_1: 'HIDDEN', PLAYER_2: 'BOOST' },
      ],
      result: { winner: 'PLAYER_1', reason: 'NO_CARDS_LEFT' },
    };
    expect(host.state).toStrictEqual(expected);
    expect(guest.state).toStrictEqual(expected);

    // Après la fin, une pose ne change plus rien.
    host.play(7, 'DOUBLE');
    await settle();
    expect(host.state).toStrictEqual(expected);
  });

  test.each<{ rounds: [Card, Card][]; result: GameResult }>([
    { rounds: [['BEATER', 'REMOVAL']], result: { winner: 'PLAYER_2', reason: 'REMOVAL' } },
    {
      rounds: [
        ['DOUBLE', 'REVEAL'],
        ['CANCEL', 'REVERSE'],
        ['BEATER', 'DOUBLE'],
      ],
      result: { winner: 'PLAYER_1', reason: 'SCORE' },
    },
    {
      rounds: [
        ['REMOVAL', 'REMOVAL'],
        ['REVEAL', 'REVEAL'],
        ['REVERSE', 'REVERSE'],
        ['BEATER', 'BEATER'],
        ['CANCEL', 'DOUBLE'],
        ['DOUBLE', 'CANCEL'],
        ['BOOST', 'BOOST'],
      ],
      result: { winner: 'DRAW', reason: 'NO_CARDS_LEFT' },
    },
  ])('les deux joueurs reçoivent la fin $result.winner, $result.reason', async (end) => {
    const game = await startGame();
    await playRounds(game, end.rounds);
    for (const { state } of [game.host, game.guest]) {
      expect(state.phase).toBe('FINISHED');
      expect(state.result).toStrictEqual(end.result);
    }
  });

  test('le contrôle des journaux trouve une clé et une carte au fond d’une exception', () => {
    const seatKey = newSeatKey();
    const secrets = { options: { seatKey }, payload: { round: 0, card: 'DOUBLE' } };
    const writers = [
      () => console.error(Object.assign(new Error('panne'), secrets)),
      () => new Logger('test').error({ client: { data: secrets } }),
    ];
    for (const write of writers) {
      write();
      expect(cardsIn(logs.join())).toEqual(['DOUBLE']);
      expect(logs.join()).toContain(seatKey);
      logs.length = 0;
    }
  });

  test('une erreur interne est journalisée sans détail et ne coupe personne', async () => {
    const { host, guest, room, settle } = await startGame();
    room.isBroken = true;
    room.wait(45_000);
    host.play(0, 'DOUBLE');
    await settle();
    expect(logs.join('\n')).toContain('onMessage : panne simulée');
    // Le battement échoue aussi, sans arrêter le serveur.
    room.wait(1);
    await eventually(() => expect(logs.join('\n')).toContain('setTimestep : panne simulée'));

    room.isBroken = false;
    room.tick(1);
    await settle();
    expect(guest.state.phase).toBe('REVEALING');
  });
});
