import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { inspect } from 'node:util';
import { ClientState, CloseCode, ErrorCode, matchMaker, Protocol, Server } from '@colyseus/core';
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
  type RevealedRound,
  ROOM_CLOSED_CODE,
  SEAT_REPLACED_CODE,
} from '@slayers-remains/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { GameRoom } from './game.room.js';

// Vrai serveur Colyseus sur un port libre, et vrais clients du SDK. Le temps de la partie n'avance
// que par wait() et tick(), jamais par l'attente du test.

/** Salon sans remplacement : vraie horloge, vrai hasard, vraie limite de messages. */
const REAL_ROOM = 'real-game';
/** Salon dont seul le temps est piloté : le hasard est celui de GameRoom. */
const TIMED_ROOM = 'timed-game';
/** Salon dont une place réservée expire vite, pour ne pas attendre les 15 secondes habituelles. */
const SHORT_ROOM = 'short-game';

const SLOTS: readonly PlayerSlot[] = ['PLAYER_1', 'PLAYER_2'];
const MINUTE = 60_000;
/** Pseudo ajouté à toutes les entrées qui n'en donnent pas. */
const NICKNAME = 'Joueur_Été';
/** Univers ajouté de même. Différent de 0, qui est aussi la valeur d'une place libre. */
const THEME = 2;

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

class ShortRoom extends TimedRoom {
  override seatReservationTimeout = 0.05;
}

let port = 0;
let gameServer: Server;
const openClients: TestClient[] = [];
const seatKeys: string[] = [];
/** Pseudos envoyés par les clients du test, refusés compris. */
const sentNicknames: string[] = [];
const logs: string[] = [];
/** Tout ce que les clients du test ont reçu : trames, réponses HTTP et erreurs. */
const received: (Uint8Array | string)[] = [];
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
        recordNickname(init?.body);
        const response = await fetch(input, init);
        const body = await response.clone().text();
        this.httpBodies.push(body);
        received.push(body);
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
        const frame = new Uint8Array(event.data.slice(0));
        this.frames.push(frame);
        received.push(frame);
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

  /** Coupe la connexion sans départ volontaire, puis attend que le salon l'ait remarqué. */
  async drop(): Promise<void> {
    this.room.connection.close();
    await disconnected(this.room.roomId, this.room.sessionId);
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

/** Client modifié : il occupe sa place, mais ne confirme son entrée que par confirm(). */
class SilentClient {
  readonly frames: Uint8Array[] = [];
  private pongs = 0;

  private constructor(
    private readonly socket: WebSocket,
    private readonly roomId: string,
    private readonly sessionId: string,
  ) {
    socket.binaryType = 'arraybuffer';
    socket.onmessage = ({ data }) => {
      const frame = new Uint8Array(data as ArrayBuffer);
      received.push(frame);
      if (frame[0] === Protocol.PING) {
        this.pongs++;
      } else {
        this.frames.push(frame);
      }
    };
  }

  /** Se connecte et attend l'accord du serveur. */
  static async open({ reservation }: Reserved): Promise<SilentClient> {
    const { processId, roomId, sessionId } = reservation;
    const url = `ws://127.0.0.1:${port}/${processId}/${roomId}?sessionId=${sessionId}`;
    const client = new SilentClient(new WebSocket(url), roomId, sessionId);
    await eventually(() => expect(client.codes).toEqual([Protocol.JOIN_ROOM]));
    return client;
  }

  get codes(): (number | undefined)[] {
    return this.frames.map(([code]) => code);
  }

  /** Même aller-retour que TestClient.sync(), possible aussi avant la confirmation. */
  async sync(): Promise<void> {
    const expected = this.pongs + 1;
    this.socket.send(new Uint8Array([Protocol.PING]));
    await eventually(() => expect(this.pongs).toBe(expected));
  }

  /** Confirme l'entrée et attend la vue privée. */
  async confirm(): Promise<void> {
    this.socket.send(new Uint8Array([Protocol.JOIN_ROOM]));
    await this.sync();
    serverRoom(this.roomId).tick(0);
    await this.sync();
  }

  async drop(): Promise<void> {
    this.socket.close();
    await disconnected(this.roomId, this.sessionId);
  }
}

/**
 * Connexion confirmée, écrite octet par octet : le WebSocket de Node refuse d'envoyer 1001, le code
 * d'une page quittée, et ne sait pas mourir sans prévenir.
 */
class RawConnection {
  private constructor(
    private readonly socket: Socket,
    readonly sessionId: string,
  ) {
    socket.on('error', () => undefined);
    socket.resume();
  }

  static async open({ reservation }: Reserved): Promise<RawConnection> {
    const { processId, roomId, sessionId } = reservation;
    const upgrade = request({
      host: '127.0.0.1',
      port,
      path: `/${processId}/${roomId}?sessionId=${sessionId}`,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': randomBytes(16).toString('base64'),
      },
    }).end();
    const [, socket] = (await once(upgrade, 'upgrade')) as [unknown, Socket];
    const connection = new RawConnection(socket, sessionId);

    const { clients } = serverRoom(roomId);
    const state = () => clients.find((client) => client.sessionId === sessionId)?.state;
    await eventually(() => expect(state()).toBe(ClientState.JOINING));
    connection.write(0x82, [Protocol.JOIN_ROOM]);
    await eventually(() => expect(state()).toBe(ClientState.JOINED));
    return connection;
  }

  /** Ferme la connexion avec ce code, comme un navigateur. */
  close(code: number): void {
    this.write(0x88, [code >> 8, code & 0xff]);
  }

  /** Coupe le socket sans prévenir. */
  destroy(): void {
    this.socket.destroy();
  }

  /** Trame WebSocket courte. Un masque de zéros est permis et laisse le contenu tel quel. */
  private write(type: number, payload: number[]): void {
    this.socket.write(Uint8Array.from([type, 0x80 | payload.length, 0, 0, 0, 0, ...payload]));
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

/** Raisons d'une manche présentes en clair. REMOVAL est exclu : c'est aussi une carte et une fin. */
function reasonsIn(...sources: Uint8Array[]): string[] {
  const text = sources.map((source) => Buffer.from(source).toString('latin1')).join();
  return ['HIGHEST_VALUE', 'LOWEST_VALUE', 'TIE'].filter((reason) => text.includes(reason));
}

/** Clés du test présentes dans ces octets ou ce texte, en hexadécimal ou en binaire. */
function seatKeysIn(...sources: (Uint8Array | string)[]): string[] {
  const buffers = sources.map((source) => Buffer.from(source));
  return seatKeys.filter((seatKey) =>
    buffers.some((bytes) => bytes.includes(seatKey) || bytes.includes(Buffer.from(seatKey, 'hex'))),
  );
}

/** Garde le pseudo d'une requête. Les plus courts sont ignorés : un journal peut les contenir par hasard. */
function recordNickname(body: unknown): void {
  const options: unknown = typeof body === 'string' ? JSON.parse(body) : null;
  if (typeof options === 'object' && options !== null && 'nickname' in options) {
    const { nickname } = options;
    if (typeof nickname === 'string' && nickname.trim().length >= 5) {
      sentNicknames.push(nickname.trim());
    }
  }
}

/** Pseudos du test présents dans ce texte. */
function nicknamesIn(text: string): string[] {
  return sentNicknames.filter((nickname) => text.includes(nickname));
}

/** Un champ à `undefined` dans les options n'est pas envoyé. */
function withDefaults(options: object): object {
  return { nickname: NICKNAME, theme: THEME, ...options };
}

function newSeatKey(): string {
  const seatKey = randomBytes(16).toString('hex');
  seatKeys.push(seatKey);
  return seatKey;
}

async function createGame(options: object = { seatKey: newSeatKey() }, roomName = GAME_ROOM) {
  const recorder = new RecordingClient();
  return firstView(
    new TestClient(recorder, await recorder.create(roomName, withDefaults(options))),
  );
}

async function joinGame(code: string, options: object = { seatKey: newSeatKey() }) {
  const recorder = new RecordingClient();
  return firstView(new TestClient(recorder, await recorder.joinById(code, withDefaults(options))));
}

/** Attend la première vue privée, qui part au battement suivant la confirmation du client. */
async function firstView(client: TestClient): Promise<TestClient> {
  await client.sync();
  const room: unknown = matchMaker.getLocalRoomById(client.room.roomId);
  if (room instanceof TimedRoom) {
    room.tick(0);
    await client.sync();
  } else {
    await eventually(() => expect(client.privateViews).not.toEqual([]));
  }
  return client;
}

type Reserved = Awaited<ReturnType<typeof reserveSeat>>;

/** Première moitié d'une entrée : la place est réservée, mais la connexion n'est pas ouverte. */
async function reserveSeat(code: string, seatKey = newSeatKey()) {
  const recorder = new RecordingClient();
  const response = await recorder.http.post(`/matchmake/joinById/${code}`, {
    body: withDefaults({ seatKey }),
  });
  return {
    recorder,
    reservation: response.data as Parameters<Client['consumeSeatReservation']>[0],
  };
}

async function openSilently(code: string, seatKey?: string): Promise<SilentClient> {
  return SilentClient.open(await reserveSeat(code, seatKey));
}

/** Rend l'erreur d'une entrée qui doit échouer. */
async function refusal(entry: Promise<unknown>): Promise<unknown> {
  const error = await entry.then(
    () => new Error("L'entrée aurait dû être refusée."),
    (reason: unknown) => reason,
  );
  received.push(inspect(error, { depth: 6 }));
  return error;
}

/** Essaie d'entrer et rend l'erreur reçue, avec tout ce que le client a vu passer. */
async function failToJoin(code: string, options: object) {
  const recorder = new RecordingClient();
  return { error: await refusal(recorder.joinById(code, withDefaults(options))), recorder };
}

/** Vérifie que ces options sont refusées à la création, avant même que le salon n'existe. */
async function expectNoRoomCreated(options: () => object): Promise<void> {
  const onCreate = vi.spyOn(GameRoom.prototype, 'onCreate');
  for (const method of ['create', 'joinOrCreate'] as const) {
    const recorder = new RecordingClient();
    const error = await refusal(recorder[method](GAME_ROOM, withDefaults(options())));
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
    expect(recorder.frames).toEqual([]);
  }
  expect(onCreate).not.toHaveBeenCalled();
  expect(await matchMaker.query({})).toEqual([]);

  // L'espion voit bien les vraies créations.
  await createGame();
  expect(onCreate).toHaveBeenCalledOnce();
}

/** Vérifie que ces options sont refusées à l'arrivée, sans prendre ni bloquer la seconde place. */
async function expectNoSeatReserved(options: () => object): Promise<void> {
  const { code, host, room } = await startWaiting();
  host.takeNews();
  const reserve = vi.spyOn(room, '_reserveSeat');

  const byCode = await failToJoin(code, options());
  const byName = new RecordingClient();
  const errors = [byCode.error, await refusal(byName.join(GAME_ROOM, withDefaults(options())))];
  for (const error of errors) {
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
  }
  expect([...byCode.recorder.frames, ...byName.frames]).toEqual([]);
  expect(reserve).not.toHaveBeenCalled();
  await host.sync();
  expect(host.takeNews()).toEqual({ shared: [], views: [] });

  // La seconde place est toujours libre.
  const guest = await joinGame(code);
  expect(reserve).toHaveBeenCalledOnce();
  expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
  expect(guest.state.phase).toBe('PLAYING');
}

/** Attend que le salon ait traité la fin de cette connexion. */
async function disconnected(code: string, sessionId: string): Promise<void> {
  const { clients } = serverRoom(code);
  await eventually(() =>
    expect(clients.map((client) => client.sessionId)).not.toContain(sessionId),
  );
}

/** Empêche le serveur de fermer cette connexion, comme si elle ne répondait plus. */
function freeze(room: GameRoom, { room: { sessionId } }: TestClient): void {
  const client = room.clients.find((candidate) => candidate.sessionId === sessionId);
  if (client === undefined) {
    throw new Error('Connexion introuvable.');
  }
  vi.spyOn(client, 'leave').mockImplementation(() => undefined);
}

function closeCode({ room }: TestClient): Promise<number> {
  return new Promise((resolve) => room.onLeave(resolve));
}

/** Le code disparaît dès que la fermeture commence, sans attendre la fin du salon. */
async function isOpen(code: string): Promise<boolean> {
  return matchMaker.driver.has(code);
}

async function expectClosed(code: string, seatKey = newSeatKey()): Promise<void> {
  expect(await isOpen(code)).toBe(false);
  await eventually(() => expect(matchMaker.getLocalRoomById(code)).toBeUndefined());
  const { error } = await failToJoin(code, { seatKey });
  expect(error).toMatchObject({ code: ErrorCode.MATCHMAKE_INVALID_ROOM_ID });
}

function serverRoom(code: string): TestRoom {
  return matchMaker.getLocalRoomById(code) as TestRoom;
}

/** Le premier, puis le second, puis le premier : chacun voit l'effet des messages de l'autre. */
async function settleBoth(first: TestClient, second: TestClient): Promise<void> {
  await first.sync();
  await second.sync();
  await first.sync();
}

/** Partie à deux, déjà commencée. `news()` attend que chacun ait tout reçu. */
async function startGame(roomName = GAME_ROOM) {
  const keys: Record<PlayerSlot, string> = { PLAYER_1: newSeatKey(), PLAYER_2: newSeatKey() };
  const host = await createGame({ seatKey: keys.PLAYER_1 }, roomName);
  const code = host.room.roomId;
  const guest = await joinGame(code, { seatKey: keys.PLAYER_2 });
  const settle = () => settleBoth(host, guest);
  const news = async () => {
    await settle();
    return { host: host.takeNews(), guest: guest.takeNews() };
  };
  await news();
  const clients: Record<PlayerSlot, TestClient> = { PLAYER_1: host, PLAYER_2: guest };
  return { code, keys, host, guest, clients, room: serverRoom(code), settle, news };
}

/** Partie créée, dont le créateur est connecté et attend. */
async function startWaiting() {
  const keys: Record<PlayerSlot, string> = { PLAYER_1: newSeatKey(), PLAYER_2: newSeatKey() };
  const host = await createGame({ seatKey: keys.PLAYER_1 });
  const code = host.room.roomId;
  return { code, keys, host, room: serverRoom(code) };
}

/** Revient à sa place avec la même clé, comme après un rechargement de la page. */
function comeBack(
  { code, keys }: { code: string; keys: Record<PlayerSlot, string> },
  slot: PlayerSlot,
): Promise<TestClient> {
  return joinGame(code, { seatKey: keys[slot] });
}

function opponentOf(slot: PlayerSlot): PlayerSlot {
  return slot === 'PLAYER_1' ? 'PLAYER_2' : 'PLAYER_1';
}

/** Range par place la valeur de ce joueur, puis celle de son adversaire. */
function bySlot<T>(slot: PlayerSlot, own: T, other: T): Record<PlayerSlot, T> {
  return slot === 'PLAYER_1'
    ? { PLAYER_1: own, PLAYER_2: other }
    : { PLAYER_1: other, PLAYER_2: own };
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
    nickname: NICKNAME,
    theme: THEME,
    score: 0,
    isConnected: true,
    absenceSecondsLeft: 75,
    hasPlayed: false,
    mustPlay: false,
    ...view,
  };
}

/** Place encore libre, ou libérée par un invité parti avant le début. */
const FREE_SEAT = player({ nickname: '', theme: 0, isConnected: false });

function without(...cards: Card[]): Card[] {
  return CARDS.filter((card) => !cards.includes(card));
}

/** Vue privée d'un joueur qui n'a encore rien posé. */
function privateView(slot: PlayerSlot, view: Partial<PrivateView> = {}): PrivateView {
  return {
    slot,
    hand: [...CARDS],
    playedCard: null,
    opponentCard: null,
    hasBoost: false,
    isCardRandom: false,
    ...view,
  };
}

function eventually(assertion: () => void | Promise<void>): Promise<void> {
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
  gameServer.define(SHORT_ROOM, ShortRoom);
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
  try {
    // Un salon vide reste ouvert pour un retour : il faut le fermer.
    await Promise.all(matchMaker.disconnectAll());
    openClients.forEach(({ room }) => room.connection.isOpen && room.connection.close());

    // Pour tous les tests : les journaux ne contiennent ni clé, ni pseudo, ni carte en dehors de
    // l'exception que le test a déclarée dans expectedLoggedCards. Aucun client ne reçoit de clé.
    expect(cardsIn(...logs)).toEqual(expectedLoggedCards);
    expect(seatKeysIn(...logs)).toEqual([]);
    expect(nicknamesIn(logs.join())).toEqual([]);
    expect(seatKeysIn(...received)).toEqual([]);
  } finally {
    // Toujours : un test en échec ne doit pas en faire échouer d'autres.
    openClients.length = 0;
    seatKeys.length = 0;
    sentNicknames.length = 0;
    logs.length = 0;
    received.length = 0;
    expectedLoggedCards.length = 0;
    crypto.draw = null;
    vi.restoreAllMocks();
  }
});

describe('entrer dans une partie', () => {
  test("le créateur attend, puis l'invité entre avec le code et la partie commence", async () => {
    const host = await createGame();
    const code = host.room.roomId;
    await host.sync();

    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(host.state).toStrictEqual({
      phase: 'WAITING',
      secondsLeft: 0,
      players: { PLAYER_1: player({}), PLAYER_2: FREE_SEAT },
      rounds: [],
    });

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

    const view = {
      hand: [...CARDS],
      playedCard: null,
      opponentCard: null,
      hasBoost: false,
      isCardRandom: false,
    };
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
  ])('clé refusée sans créer de salon ni réserver de place : %s', async (_, options) => {
    await expectNoRoomCreated(() => options);
    await expectNoSeatReserved(() => options);
  });

  test('une clé déjà prise rend la même place, sans prendre la seconde', async () => {
    const game = await startWaiting();
    const closed = closeCode(game.host);
    const host = await comeBack(game, 'PLAYER_1');

    expect(await closed).toBe(SEAT_REPLACED_CODE);
    expect(host.state.phase).toBe('WAITING');
    expect(host.privateViews).toStrictEqual([privateView('PLAYER_1')]);

    const guest = await joinGame(game.code);
    expect(guest.state.phase).toBe('PLAYING');
    expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
  });

  test('le refus est le même pour une clé mal formée ou en trop', async () => {
    const code = (await createGame()).room.roomId;
    const malformed = await failToJoin(code, { seatKey: 'abc' });
    await joinGame(code);
    const third = await failToJoin(code, { seatKey: newSeatKey() });

    for (const { error } of [malformed, third]) {
      expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
    }
    // Une clé mal formée est refusée avant toute connexion.
    expect(malformed.recorder.frames).toEqual([]);
    expect(third.recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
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

  test.each<[string, PlayerSlot | null]>([
    ['les deux joueurs présents', null],
    ['PLAYER_1 absent', 'PLAYER_1'],
    ['PLAYER_2 absent', 'PLAYER_2'],
  ])('un troisième joueur est refusé sans rien recevoir, %s', async (_, absent) => {
    const { code, host, clients, news } = await startGame();
    host.play(0, 'DOUBLE');
    await news();
    if (absent !== null) {
      await clients[absent].drop();
    }
    const guest = clients[absent === 'PLAYER_2' ? 'PLAYER_1' : 'PLAYER_2'];
    await guest.sync();
    const before = guest.state;

    const { error, recorder } = await failToJoin(code, { seatKey: newSeatKey() });
    await guest.sync();

    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    expect(recorder.frames.map((frame) => frame[0])).toEqual([Protocol.ERROR]);
    expect(recorder.messages).toEqual([]);
    expect(guest.state).toStrictEqual(before);
  });

  test.each(SLOTS)(
    "les clés d'un autre salon sont refusées, salon complet puis %s absent",
    async (absent) => {
      const other = await startGame();
      const { code, clients, news } = await startGame();
      const present = clients[opponentOf(absent)];
      clients[absent].play(0, 'DOUBLE');
      await news();

      const expectRefusals = async () => {
        const before = present.state;
        for (const seatKey of Object.values(other.keys)) {
          const { error, recorder } = await failToJoin(code, { seatKey });
          expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
          expect(recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
        }
        await present.sync();
        expect(present.takeNews()).toEqual({ shared: [], views: [] });
        expect(present.state).toStrictEqual(before);
      };
      await expectRefusals();
      await clients[absent].sync();
      expect(clients[absent].takeNews()).toEqual({ shared: [], views: [] });

      await clients[absent].drop();
      await present.sync();
      present.takeNews();
      expect(present.state.players[absent].isConnected).toBe(false);
      await expectRefusals();
    },
  );

  test("la partie n'est trouvable que par son code", async () => {
    const host = await createGame();
    const code = host.room.roomId;
    const stranger = new RecordingClient();
    const seatKey = newSeatKey();

    await expect(stranger.join(GAME_ROOM, withDefaults({ seatKey }))).rejects.toMatchObject({
      code: ErrorCode.MATCHMAKE_INVALID_CRITERIA,
    });
    const other = new TestClient(
      stranger,
      await stranger.joinOrCreate(GAME_ROOM, withDefaults({ seatKey })),
    );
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
      const body = method === 'POST' ? JSON.stringify(withDefaults({ seatKey })) : null;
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

describe('pseudo', () => {
  const entry = (nickname?: unknown) => ({ seatKey: newSeatKey(), nickname });

  const refused: [string, unknown][] = [
    ['absent', undefined],
    ['null', null],
    ['nombre', 123456],
    ['booléen', true],
    ['tableau', ['Maëlle']],
    ['objet', { nickname: 'Maëlle', length: 6 }],
    ['vide', ''],
    ['espaces', '     '],
    ['trop court', 'a'],
    ['trop long', 'a'.repeat(25)],
    ['50 000 caractères', 'a'.repeat(50_000)],
    ['espace au milieu', 'Jean Paul'],
    ['tiret', 'Jean-Paul'],
    ['balise', '<b>Jean</b>'],
    ['emoji', 'Maëlle\u{1F600}'],
    ['caractère invisible', 'Maëlle\u200B'],
    ['cyrillique', 'M\u0430ëlle'],
    ['uniquement des _', '_____'],
  ];

  test.each(refused)('refusé avant toute création de salon : %s', (_, nickname) =>
    expectNoRoomCreated(() => entry(nickname)),
  );

  test.each(refused)('refusé sans réserver de place : %s', (_, nickname) =>
    expectNoSeatReserved(() => entry(nickname)),
  );

  test('des options qui ne sont pas un objet sont refusées sans créer de salon', async () => {
    for (const body of ['null', '[]', '"Maëlle"', '42']) {
      const response = await fetch(`http://127.0.0.1:${port}/matchmake/create/${GAME_ROOM}`, {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      });
      expect(response.ok, body).toBe(false);
    }
    expect(await matchMaker.query({})).toEqual([]);
  });

  /** Pseudos vus par ce joueur, dans l'ordre des places. */
  const seenBy = ({ state: { players } }: TestClient) => [
    players.PLAYER_1.nickname,
    players.PLAYER_2.nickname,
  ];

  /** Partie entre Léo et Maëlle, dont les pseudos sont envoyés avec des bords et des accents séparés. */
  async function startNamedGame() {
    const keys: Record<PlayerSlot, string> = { PLAYER_1: newSeatKey(), PLAYER_2: newSeatKey() };
    const host = await createGame({ seatKey: keys.PLAYER_1, nickname: ' Le\u0301onard ' });
    const code = host.room.roomId;
    expect(seenBy(host)).toEqual(['Léonard', '']);
    const guest = await joinGame(code, { seatKey: keys.PLAYER_2, nickname: 'Mae\u0308lle' });
    await host.sync();
    const clients: Record<PlayerSlot, TestClient> = { PLAYER_1: host, PLAYER_2: guest };
    return { code, keys, host, guest, clients, room: serverRoom(code) };
  }

  test('les deux joueurs reçoivent les deux pseudos nettoyés, fin comprise', async () => {
    const { host, guest } = await startNamedGame();
    expect([seenBy(host), seenBy(guest)]).toEqual([
      ['Léonard', 'Maëlle'],
      ['Léonard', 'Maëlle'],
    ]);
    await guest.room.leave();
    await host.sync();
    expect(host.state.phase).toBe('FINISHED');
    expect(seenBy(host)).toEqual(['Léonard', 'Maëlle']);
  });

  test('deux joueurs peuvent avoir le même pseudo', async () => {
    const host = await createGame(entry('Maëlle'));
    const guest = await joinGame(host.room.roomId, entry('Maëlle'));
    expect(seenBy(guest)).toEqual(['Maëlle', 'Maëlle']);
    expect(guest.state.phase).toBe('PLAYING');
  });

  test.each(SLOTS)('%s ne change pas de pseudo en revenant', async (slot) => {
    const game = await startNamedGame();
    const { code, keys, clients } = game;
    const other = clients[opponentOf(slot)];
    const opponentNickname = slot === 'PLAYER_1' ? 'Maëlle' : 'Léonard';

    await clients[slot].drop();
    for (const nickname of ['Imposteur', opponentNickname]) {
      const back = await joinGame(code, { seatKey: keys[slot], nickname });
      await other.sync();
      expect(back.privateViews[0]?.slot).toBe(slot);
      expect(seenBy(back)).toEqual(['Léonard', 'Maëlle']);
      expect(seenBy(other)).toEqual(['Léonard', 'Maëlle']);
    }
  });

  test("le créateur coupé pendant l'attente ne change pas de pseudo en revenant", async () => {
    const seatKey = newSeatKey();
    const host = await createGame({ seatKey, nickname: 'Léonard' });
    const code = host.room.roomId;
    await host.drop();

    const back = await joinGame(code, { seatKey, nickname: 'Imposteur' });
    expect(back.state.phase).toBe('WAITING');
    expect(back.privateViews[0]?.slot).toBe('PLAYER_1');
    expect(seenBy(back)).toEqual(['Léonard', '']);

    const guest = await joinGame(code, entry('Maëlle'));
    expect(seenBy(guest)).toEqual(['Léonard', 'Maëlle']);
  });

  test.each(SLOTS)('%s coupé après la fin ne change pas de pseudo en revenant', async (slot) => {
    const { code, keys, host, guest, clients, room } = await startNamedGame();
    const other = clients[opponentOf(slot)];
    host.play(0, 'REMOVAL');
    guest.play(0, 'BEATER');
    await settleBoth(host, guest);
    room.tick(4_000);
    await settleBoth(host, guest);
    expect(other.state.phase).toBe('FINISHED');
    await clients[slot].drop();

    const back = await joinGame(code, { seatKey: keys[slot], nickname: 'Imposteur' });
    await other.sync();
    expect(back.state.phase).toBe('FINISHED');
    expect(back.privateViews[0]?.slot).toBe(slot);
    expect(seenBy(back)).toEqual(['Léonard', 'Maëlle']);
    expect(seenBy(other)).toEqual(['Léonard', 'Maëlle']);
  });

  test.each(SLOTS)(
    'un retour de %s sans pseudo valide est refusé, mais sa place reste à lui',
    async (slot) => {
      const { code, keys, clients } = await startNamedGame();
      await clients[slot].drop();
      for (const nickname of [undefined, 'Jean-Paul', '_____']) {
        const { error, recorder } = await failToJoin(code, { seatKey: keys[slot], nickname });
        expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
        expect(recorder.frames).toEqual([]);
      }
      const back = await joinGame(code, { seatKey: keys[slot], nickname: 'Autre_nom' });
      expect(back.privateViews[0]?.slot).toBe(slot);
      expect(seenBy(back)).toEqual(['Léonard', 'Maëlle']);
    },
  );

  test.each<[string, (guest: TestClient) => Promise<unknown>]>([
    ['coupé', (guest) => guest.drop()],
    ['parti', (guest) => guest.room.leave()],
  ])("le pseudo d'un invité %s avant le début est effacé", async (_, exit) => {
    const game = await startWaiting();
    await game.host.drop();
    const seatKey = newSeatKey();
    const first = await joinGame(game.code, { seatKey, nickname: 'Maëlle' });
    expect(seenBy(first)).toEqual([NICKNAME, 'Maëlle']);
    await exit(first);
    expect(game.room.state.players.PLAYER_2.nickname).toBe('');

    // Le même invité revient par une nouvelle entrée : son nouveau pseudo compte.
    const again = await joinGame(game.code, { seatKey, nickname: 'Zoé_2' });
    expect(seenBy(again)).toEqual([NICKNAME, 'Zoé_2']);
    await exit(again);

    const other = await joinGame(game.code, entry('Autre_nom'));
    expect(seenBy(other)).toEqual([NICKNAME, 'Autre_nom']);
    const host = await comeBack(game, 'PLAYER_1');
    expect(seenBy(host)).toEqual([NICKNAME, 'Autre_nom']);
  });

  test('aucun message ne change le pseudo pendant la partie', async () => {
    const { host, guest } = await startNamedGame();
    await settleBoth(host, guest);
    host.takeNews();
    guest.takeNews();
    for (const type of ['nickname', 'set-nickname', PRIVATE_VIEW, PLAY_CARD]) {
      host.room.send(type, { nickname: 'Imposteur' });
      host.room.send(type, { round: 0, card: 'DOUBLE', nickname: 'Imposteur' });
    }
    await settleBoth(host, guest);
    expect([host.takeNews(), guest.takeNews()]).toEqual([
      { shared: [], views: [] },
      { shared: [], views: [] },
    ]);
    expect(seenBy(guest)).toEqual(['Léonard', 'Maëlle']);
  });

  test('un tiers refusé ne reçoit pas les pseudos des joueurs', async () => {
    const { code } = await startNamedGame();
    const { error, recorder } = await failToJoin(code, entry('Curieux'));
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    const seen = [...recorder.frames, ...recorder.httpBodies].map((part) =>
      Buffer.from(part).toString(),
    );
    expect(seen.join()).not.toMatch(/Léonard|Maëlle/);
  });

  test('les journaux ne contiennent aucun pseudo, refus et panne compris', async () => {
    const { code, room, host } = await startNamedGame();
    await failToJoin(code, entry('Curieux'));
    await failToJoin(code, entry('Jean-Paul'));
    room.isBroken = true;
    room.wait(45_000);
    host.play(0, 'DOUBLE');
    await host.sync();

    expect(logs.join()).toContain('Entrée refusée.');
    expect(logs.join()).toContain('panne simulée');
    expect(sentNicknames).toEqual(['Le\u0301onard', 'Mae\u0308lle', 'Curieux', 'Jean-Paul']);
    // Le contrôle final cherche le texte envoyé ; les formes nettoyées sont cherchées ici.
    expect(logs.join()).not.toMatch(/Léonard|Maëlle|Curieux|Jean-Paul/);
  });
});

describe('univers', () => {
  const themesOf = ({ state: { players } }: TestClient) => [
    players.PLAYER_1.theme,
    players.PLAYER_2.theme,
  ];
  const refused: [string, unknown][] = [
    ['absent', undefined],
    ['null', null],
    ['négatif', -1],
    ['trop grand', 4],
    ['décimal', 1.5],
    ['texte', '1'],
    ['booléen', true],
    ['tableau', [1]],
    ['objet', { theme: 1 }],
  ];
  const entry = (theme: unknown) => ({ seatKey: newSeatKey(), theme });

  test.each(refused)('refusé avant toute création de salon : %s', (_, theme) =>
    expectNoRoomCreated(() => entry(theme)),
  );

  test.each(refused)('refusé sans réserver de place : %s', (_, theme) =>
    expectNoSeatReserved(() => entry(theme)),
  );

  test.each([
    [0, 3],
    [3, 0],
    [1, 2],
    [1, 1],
  ])("les deux joueurs reçoivent l'univers de chacun : %i et %i", async (hostTheme, guestTheme) => {
    const host = await createGame(entry(hostTheme));
    expect(themesOf(host)).toEqual([hostTheme, 0]);
    const guest = await joinGame(host.room.roomId, entry(guestTheme));
    await host.sync();
    expect(themesOf(host)).toEqual([hostTheme, guestTheme]);
    expect(themesOf(guest)).toEqual([hostTheme, guestTheme]);
  });

  test.each(SLOTS)("%s ne change pas d'univers en revenant", async (slot) => {
    const { code, keys, clients } = await startGame();
    const other = clients[opponentOf(slot)];
    await clients[slot].drop();
    const back = await joinGame(code, { seatKey: keys[slot], theme: 3 });
    await other.sync();
    expect(back.privateViews[0]?.slot).toBe(slot);
    expect([themesOf(back), themesOf(other)]).toEqual([
      [THEME, THEME],
      [THEME, THEME],
    ]);
  });

  test('un retour sans univers valide est refusé, mais la place reste au joueur', async () => {
    const { code, keys, guest } = await startGame();
    await guest.drop();
    const { error, recorder } = await failToJoin(code, { seatKey: keys.PLAYER_2, theme: 4 });
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED, message: 'Entrée refusée.' });
    expect(recorder.frames).toEqual([]);
    const back = await joinGame(code, { seatKey: keys.PLAYER_2 });
    expect(back.privateViews[0]?.slot).toBe('PLAYER_2');
  });

  test.each<[string, (guest: TestClient) => Promise<unknown>]>([
    ['coupé', (guest) => guest.drop()],
    ['parti', (guest) => guest.room.leave()],
  ])("l'univers d'un invité %s avant le début est libéré avec sa place", async (_, exit) => {
    const game = await startWaiting();
    await game.host.drop();
    const seatKey = newSeatKey();
    await exit(await joinGame(game.code, { seatKey, theme: 3 }));
    expect(game.room.state.players.PLAYER_2.theme).toBe(0);

    // Le navigateur renvoie son univers : le même invité retrouve donc le sien.
    const again = await joinGame(game.code, { seatKey, theme: 3 });
    expect(themesOf(again)).toEqual([THEME, 3]);
    await exit(again);

    const other = await joinGame(game.code, entry(1));
    expect(themesOf(other)).toEqual([THEME, 1]);
  });
});

describe('anti-triche sur les octets reçus', () => {
  /** Trames reçues par ce client pendant l'action, réponses aux pings exclues. */
  async function framesDuring(client: TestClient, action: () => Promise<unknown>) {
    const start = client.recorder.frames.length;
    await action();
    return client.recorder.frames.slice(start).filter(([code]) => code !== Protocol.PING);
  }

  describe.each(SLOTS)('%s pose une carte', (slot) => {
    /** Manche 1, puis octets reçus par chacun quand `slot` pose CANCEL à la manche 2. */
    async function playCancelAfter(ownCard: Card, otherCard: Card) {
      const game = await startGame();
      const { clients, news } = game;
      const cards = bySlot(slot, ownCard, otherCard);
      await playRounds(game, [[cards.PLAYER_1, cards.PLAYER_2]]);
      expect(clients[slot].privateViews.at(-1)?.hasBoost).toBe(ownCard === 'BOOST');

      let own: Uint8Array[] = [];
      const opponent = await framesDuring(clients[opponentOf(slot)], async () => {
        own = await framesDuring(clients[slot], async () => {
          clients[slot].play(1, 'CANCEL');
          await news();
        });
      });
      expect(clients[slot].state.players[slot].hasPlayed).toBe(true);
      return { own, opponent };
    }

    test('de dos, aucun octet ne la nomme, ni chez lui ni chez son adversaire', async () => {
      const { own, opponent } = await playCancelAfter('BOOST', 'DOUBLE');
      expect(cardsIn(...own)).toEqual(without('BOOST', 'CANCEL'));
      expect(opponent.map(([code]) => code)).toEqual([Protocol.ROOM_STATE_PATCH]);
      expect(cardsIn(...opponent)).toEqual([]);
    });

    test('vue grâce à REVEAL, elle est nommée chez les deux', async () => {
      const { own, opponent } = await playCancelAfter('BOOST', 'REVEAL');
      expect(cardsIn(...own)).toEqual(without('BOOST'));
      expect(cardsIn(...opponent)).toEqual(without('REVEAL'));
    });

    // BOOST et BEATER gagnent tous les deux un point : seul le +2 distingue les deux parties.
    test.each<[string, Card]>([
      ['de dos', 'DOUBLE'],
      ['vue grâce à REVEAL', 'REVEAL'],
    ])("avec ou sans +2, l'adversaire reçoit les mêmes octets : carte %s", async (_, otherCard) => {
      const boosted = await playCancelAfter('BOOST', otherCard);
      const ordinary = await playCancelAfter('BEATER', otherCard);
      expect(boosted.opponent.length).toBeGreaterThan(0);
      expect(boosted.opponent).toEqual(ordinary.opponent);
    });
  });

  describe.each(SLOTS)('la carte de %s est tirée au hasard', (slot) => {
    /**
     * REMOVAL sort de la main de `slot` à la manche 2, tirée au hasard ou posée 1 ms plus tôt. Rend
     * ce que chacun reçoit à cet instant. Avec REVEAL à la manche 1, l'adversaire voit cette carte.
     */
    async function removalAfter(otherCard: Card, isRandom: boolean) {
      const game = await startGame();
      const { clients, room, settle, news } = game;
      const other = opponentOf(slot);
      const cards = bySlot<Card>(slot, 'BOOST', otherCard);
      await playRounds(game, [[cards.PLAYER_1, cards.PLAYER_2]]);
      if (otherCard !== 'REVEAL') {
        clients[other].play(1, 'CANCEL');
      }
      await settle();
      room.tick(44_999);
      await news();

      const opponentFrames = await framesDuring(clients[other], async () => {
        if (isRandom) {
          room.tick(1);
        } else {
          clients[slot].play(1, 'REMOVAL');
        }
        await settle();
      });
      expect(clients[other].state.players[slot].hasPlayed).toBe(true);
      const { host, guest } = await news();
      const received = { PLAYER_1: host, PLAYER_2: guest };
      return { own: received[slot], opponent: received[other], opponentFrames, clients };
    }

    test.each<{ name: string; otherCard: Card; seen: Card | null }>([
      { name: 'révélée aussitôt', otherCard: 'DOUBLE', seen: null },
      { name: 'vue grâce à REVEAL', otherCard: 'REVEAL', seen: 'REMOVAL' },
    ])(
      "$name : lui seul l'apprend, l'adversaire reçoit les mêmes octets qu'après une pose",
      async ({ otherCard, seen }) => {
        const random = await removalAfter(otherCard, true);
        const chosen = await removalAfter(otherCard, false);

        const ownView = privateView(slot, { hand: without('REMOVAL', 'BOOST'), playedCard: seen });
        expect(random.own.views).toStrictEqual([{ ...ownView, isCardRandom: true }]);
        expect(chosen.own.views).toStrictEqual([ownView]);

        const opponentView = privateView(opponentOf(slot), {
          hand: without('REVEAL'),
          opponentCard: 'REMOVAL',
        });
        expect(random.opponent.views).toStrictEqual(seen === null ? [] : [opponentView]);
        expect(random.opponentFrames.length).toBeGreaterThan(0);
        expect(random.opponentFrames).toEqual(chosen.opponentFrames);
        const { privateViews } = random.clients[opponentOf(slot)];
        expect(privateViews.some(({ isCardRandom }) => isCardRandom)).toBe(false);
      },
    );
  });

  test("l'état commun n'a aucun champ pour une carte tirée au hasard", async () => {
    const { host, guest, room, settle } = await startGame();
    room.tick(45_000);
    await settle();
    for (const { recorder } of [host, guest]) {
      const shared = recorder.frames.filter(([code]) => code !== Protocol.ROOM_DATA);
      const text = Buffer.concat(shared).toString('latin1');
      // JOIN_ROOM décrit tous les champs de l'état : le détecteur y trouve bien leurs noms.
      expect(text).toContain('mustPlay');
      expect(text).not.toMatch(/random/i);
    }
  });

  test('le résultat de la manche ne part que pendant la révélation', async () => {
    const game = await startGame();
    const { host, guest, room, settle } = game;
    const rounds: { cards: [Card, Card]; expected: Omit<RevealedRound, PlayerSlot> }[] = [
      {
        cards: ['REVEAL', 'REVERSE'],
        expected: { winner: 'PLAYER_1', reason: 'LOWEST_VALUE', points: 1 },
      },
      { cards: ['BEATER', 'BEATER'], expected: { winner: 'DRAW', reason: 'TIE', points: 0 } },
      {
        cards: ['REMOVAL', 'DOUBLE'],
        expected: { winner: 'PLAYER_2', reason: 'HIGHEST_VALUE', points: 2 },
      },
    ];

    for (const [round, { cards, expected }] of rounds.entries()) {
      // PLAYER_2 d'abord : à la manche 2, REVEAL l'impose.
      const before = await framesDuring(host, async () => {
        guest.play(round, cards[1]);
        await settle();
      });
      expect(reasonsIn(...before)).toEqual([]);
      expect(host.state).not.toHaveProperty('revealedRound');

      const during = await framesDuring(host, async () => {
        host.play(round, cards[0]);
        await settle();
      });
      expect(reasonsIn(...during)).toEqual([expected.reason]);
      for (const { state } of [host, guest]) {
        expect(state.revealedRound).toMatchObject(expected);
      }

      const after = await framesDuring(host, async () => {
        room.tick(4_000);
        await settle();
      });
      expect(reasonsIn(...after)).toEqual([]);
      for (const { state } of [host, guest]) {
        expect(state).not.toHaveProperty('revealedRound');
      }
    }

    // L'état complet reçu au retour ne garde rien non plus.
    await guest.drop();
    const back = await comeBack(game, 'PLAYER_2');
    expect(reasonsIn(...back.recorder.frames)).toEqual([]);
    expect(back.state).not.toHaveProperty('revealedRound');
  });

  /** Manche 1 : ce joueur perd DOUBLE contre CANCEL. Prouve aussi que le détecteur la trouve. */
  async function loseDouble(
    { clients, room, settle }: Awaited<ReturnType<typeof startGame>>,
    slot: PlayerSlot,
  ): Promise<void> {
    clients[slot].play(0, 'DOUBLE');
    clients[opponentOf(slot)].play(0, 'CANCEL');
    await settle();
    expect(cardsIn(...clients[slot].takeNews().shared)).toEqual(['DOUBLE', 'CANCEL']);
    room.tick(4_000);
    await settle();
  }

  test('une carte est invisible avant la révélation et après avoir été recachée', async () => {
    const { host, guest, room, news } = await startGame();
    const inHand: PrivateView = {
      slot: 'PLAYER_1',
      hand: [],
      playedCard: null,
      opponentCard: null,
      hasBoost: false,
      isCardRandom: false,
    };

    // Manche 1 : la carte posée ne se voit nulle part, sauf par son absence dans la main de l'hôte.
    const hostFrameCount = host.recorder.frames.length;
    host.play(0, 'CANCEL');
    let received = await news();
    expect(cardsIn(...received.guest.shared)).toEqual([]);
    expect(cardsIn(...received.host.shared)).toEqual([]);
    expect(received.guest.views).toEqual([]);
    expect(received.host.views).toStrictEqual([
      { ...inHand, hand: without('CANCEL'), playedCard: null },
    ]);
    // Même son propre navigateur ne reçoit plus le nom de la carte posée.
    expect(cardsIn(...host.recorder.frames.slice(hostFrameCount))).toEqual(without('CANCEL'));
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
      PLAYER_1: { card: 'DOUBLE', finalValue: 4, isPowerCancelled: true },
      PLAYER_2: { card: 'CANCEL', finalValue: 5, isPowerCancelled: false },
      winner: 'PLAYER_2',
      reason: 'HIGHEST_VALUE',
      points: 1,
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
        isCardRandom: false,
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
        [viewerSlot]: { card: 'CANCEL', finalValue: 5, isPowerCancelled: false },
        [otherSlot]: { card: 'DOUBLE', finalValue: 6, isPowerCancelled: true },
        winner: otherSlot,
        reason: 'HIGHEST_VALUE',
        points: 1,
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

  test('aucune clé ne sort du serveur, retours et refus compris', async () => {
    const game = await startGame();
    const { code, host, guest, room, settle } = game;
    host.play(0, 'DOUBLE');
    guest.play(0, 'BOOST');
    await settle();
    room.tick(4_000);
    await host.drop();
    const back = await comeBack(game, 'PLAYER_1');
    await comeBack(game, 'PLAYER_2');
    await failToJoin(code, { seatKey: newSeatKey() });
    await failToJoin('AAAAAA', { seatKey: game.keys.PLAYER_1 });
    await back.sync();

    // Toutes les clés sont cherchées ici et, pour chaque test, dans afterEach.
    expect(seatKeys).toHaveLength(3);
    expect(received.length).toBeGreaterThan(20);
    expect(seatKeysIn(...received)).toEqual([]);
    expect(logs.join()).toContain('Entrée refusée.');
    expect(seatKeysIn(...logs)).toEqual([]);
  });

  test("l'état complet envoyé en cours de partie ne contient aucune carte cachée", async () => {
    const { code, host, room } = await startWaiting();
    const guest = await openSilently(code);

    // Manche 1 : DOUBLE bat REMOVAL, tirée au hasard. Manche 2 : CANCEL est posée, pas révélée.
    host.play(0, 'DOUBLE');
    await host.sync();
    room.tick(45_000);
    await host.sync();
    expect(host.state.revealedRound?.PLAYER_2.card).toBe('REMOVAL');
    room.tick(4_000);
    host.play(1, 'CANCEL');
    await host.sync();
    await guest.sync();
    expect(guest.codes).toEqual([Protocol.JOIN_ROOM]);

    await guest.confirm();
    expect(guest.codes).toEqual([Protocol.JOIN_ROOM, Protocol.ROOM_STATE, Protocol.ROOM_DATA]);
    const [, fullState, view] = guest.frames;
    expect(cardsIn(fullState ?? '')).toEqual(['DOUBLE']);
    // Une seule vue privée, déjà à jour : sa main n'a plus REMOVAL.
    expect(cardsIn(view ?? '')).toEqual(without('REMOVAL'));
  });

  test.each(SLOTS)(
    'une carte recachée ne revient dans aucun octet après un retour de %s',
    async (slot) => {
      const game = await startGame();
      const { room, clients } = game;
      await loseDouble(game, slot);
      await clients[slot].drop();

      const back = await comeBack(game, slot);
      room.tick(1_000);
      await back.sync();
      expect(back.state.rounds).toStrictEqual([bySlot(slot, 'HIDDEN', 'CANCEL')]);
      expect(cardsIn(...back.recorder.frames)).toEqual(without('DOUBLE'));
    },
  );

  test.each(SLOTS)(
    'une confirmation tardive de %s ne donne pas la carte adverse recachée entre-temps',
    async (slot) => {
      const game = await startGame(TIMED_ROOM);
      const { code, keys, room, clients, settle } = game;
      const other = clients[opponentOf(slot)];
      await loseDouble(game, slot);

      clients[slot].play(1, 'REVEAL');
      other.play(1, 'BEATER');
      await settle();
      room.tick(4_000);
      other.play(2, 'DOUBLE');
      await settle();
      expect(clients[slot].privateViews.at(-1)?.opponentCard).toBe('DOUBLE');

      await clients[slot].drop();
      const back = await openSilently(code, keys[slot]);
      // Dernière carte de sa main : BEATER, qui bat DOUBLE.
      crypto.draw = (max) => max - 1;
      other.takeNews();
      room.tick(45_000);
      await other.sync();
      expect(cardsIn(...other.takeNews().shared)).toEqual(['DOUBLE', 'BEATER']);
      room.tick(4_000);

      await back.confirm();
      expect(back.codes).toContain(Protocol.ROOM_DATA);
      expect(cardsIn(...back.frames)).toEqual(without('REVEAL', 'DOUBLE'));
    },
  );

  test.each(SLOTS)(
    'une confirmation tardive de %s ne donne pas sa propre carte recachée entre-temps',
    async (slot) => {
      const { code, keys, room, clients, settle } = await startGame();
      const other = clients[opponentOf(slot)];
      clients[slot].play(0, 'DOUBLE');
      await settle();
      await clients[slot].drop();
      const back = await openSilently(code, keys[slot]);

      await other.sync();
      other.takeNews();
      other.play(0, 'CANCEL');
      await other.sync();
      expect(cardsIn(...other.takeNews().shared)).toEqual(['DOUBLE', 'CANCEL']);
      room.tick(4_000);

      await back.confirm();
      expect(back.codes).toContain(Protocol.ROOM_DATA);
      expect(cardsIn(...back.frames)).toEqual(without('DOUBLE'));
    },
  );

  test.each(SLOTS)('avant sa confirmation, %s ne reçoit que JOIN_ROOM', async (slot) => {
    const { code, keys, room, clients } = await startGame();
    const other = clients[opponentOf(slot)];
    await clients[slot].drop();
    const back = await openSilently(code, keys[slot]);

    room.tick(1_000);
    other.play(0, 'DOUBLE');
    await other.sync();
    room.tick(1_000);
    await back.sync();
    expect(back.codes).toEqual([Protocol.JOIN_ROOM]);
    expect(cardsIn(...back.frames)).toEqual([]);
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
    const settle = () => settleBoth(host, guest);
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
    const closed = closeCode(host);

    for (let index = 0; index < 40; index++) {
      host.play(0, index === 0 ? 'DOUBLE' : 'BOOST');
    }

    expect(await closed).toBe(CloseCode.WITH_ERROR);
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

  test.each(SLOTS)(
    'une carte de %s arrivée trop tard : il apprend que la sienne est tirée au hasard',
    async (slot) => {
      const { clients, room, settle } = await startGame();
      const opponent = clients[opponentOf(slot)];
      opponent.play(0, 'CANCEL');
      await settle();
      clients[slot].takeNews();
      opponent.takeNews();
      room.wait(45_000);
      clients[slot].play(0, 'DOUBLE');
      await settle();

      const view = privateView(slot, { hand: without('REMOVAL') });
      expect(clients[slot].takeNews().views).toStrictEqual([{ ...view, isCardRandom: true }]);
      room.tick(3_999);
      await settle();
      expect(clients[slot].takeNews().views).toEqual([]);

      // La révélation terminée, une nouvelle vue retire l'information.
      room.tick(1);
      await settle();
      expect(clients[slot].takeNews().views).toStrictEqual([view]);
      expect(opponent.takeNews().views).toEqual([]);
    },
  );

  test('les deux en retard : chacun apprend que sa carte est tirée au hasard', async () => {
    const { room, news } = await startGame();
    room.tick(45_000);
    const { host, guest } = await news();
    const view = { hand: without('REMOVAL'), isCardRandom: true };
    expect(host.views).toStrictEqual([privateView('PLAYER_1', view)]);
    expect(guest.views).toStrictEqual([privateView('PLAYER_2', view)]);
  });

  test.each(SLOTS)('la fin de la partie retire à %s cette information', async (slot) => {
    const { clients, room, settle } = await startGame();
    clients[opponentOf(slot)].play(0, 'BEATER');
    await settle();
    room.tick(45_000);
    await settle();
    expect(clients[slot].privateViews.at(-1)?.isCardRandom).toBe(true);

    room.tick(4_000);
    await settle();
    expect(clients[slot].state.result).toStrictEqual({ winner: slot, reason: 'REMOVAL' });
    expect(clients[slot].privateViews.at(-1)).toStrictEqual(
      privateView(slot, { hand: without('REMOVAL') }),
    );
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
    await host.drop();
    await guest.sync();
    expect(guest.state.players.PLAYER_1.isConnected).toBe(false);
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

  test('le vrai salon avance tout seul', async () => {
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
      const { code, clients, room, news } = await startGame();
      const opponent = clients[winner];
      room.tick(3_000);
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

      // Le salon attend 75 secondes après le dernier départ.
      room.tick(10 * MINUTE);
      await opponent.room.leave();
      room.tick(74_999);
      expect(await isOpen(code)).toBe(true);
      room.tick(1);
      await expectClosed(code);
    });

    test('une déconnexion met le jeu en pause, puis fait perdre après 75 secondes', async () => {
      const { clients, room, news } = await startGame();
      const opponent = clients[winner];
      clients[absent].play(0, 'DOUBLE');
      await news();
      await clients[absent].drop();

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

  describe.each(SLOTS)('%s part au début de la partie', (slot) => {
    const winner = opponentOf(slot);
    test.each<[number, GameResult]>([
      [2_999, { winner: 'NONE', reason: 'EARLY_LEAVE' }],
      [3_000, { winner, reason: 'FORFEIT' }],
      [3_001, { winner, reason: 'FORFEIT' }],
    ])('après %i ms', async (ms, result) => {
      const { code, clients, room, news } = await startGame();
      const opponent = clients[winner];
      clients[slot].play(0, 'DOUBLE');
      await news();
      room.wait(ms);
      expect(await clients[slot].room.leave()).toBe(CloseCode.CONSENTED);
      await opponent.sync();

      expect(opponent.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: { PLAYER_1: player({}), PLAYER_2: player({}) },
        rounds: [],
        result,
      });
      const { shared, views } = opponent.takeNews();
      expect(cardsIn(...shared)).toEqual([]);
      expect(views).toEqual([]);
      expect(await isOpen(code)).toBe(true);
      expect(opponent.room.connection.isOpen).toBe(true);
    });

    test('une coupure avant 3 secondes ne termine pas la partie', async () => {
      const game = await startGame();
      const opponent = game.clients[winner];
      game.room.wait(1_000);
      await game.clients[slot].drop();
      await opponent.sync();
      expect(opponent.state.phase).toBe('PLAYING');
      expect(opponent.state.players[slot].isConnected).toBe(false);

      const back = await comeBack(game, slot);
      expect(back.state.phase).toBe('PLAYING');
      expect(back.privateViews).toStrictEqual([privateView(slot)]);
    });
  });

  test("un créateur parti pendant une arrivée ferme le salon, et l'invité est refusé", async () => {
    const { code, host } = await startWaiting();
    const { recorder, reservation } = await reserveSeat(code);
    expect(await host.room.leave()).toBe(CloseCode.CONSENTED);

    const error = await refusal(recorder.consumeSeatReservation(reservation));
    expect(error).toMatchObject({ code: ErrorCode.MATCHMAKE_EXPIRED });
    expect(recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
    await expectClosed(code);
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

  test('le contrôle des journaux trouve une clé, un pseudo et une carte au fond d’une exception', () => {
    const seatKey = newSeatKey();
    recordNickname(JSON.stringify({ nickname: NICKNAME }));
    const secrets = {
      options: { seatKey, nickname: NICKNAME },
      payload: { round: 0, card: 'DOUBLE' },
    };
    const writers = [
      () => console.error(Object.assign(new Error('panne'), secrets)),
      () => new Logger('test').error({ client: { data: secrets } }),
    ];
    for (const write of writers) {
      write();
      expect(cardsIn(logs.join())).toEqual(['DOUBLE']);
      expect(logs.join()).toContain(seatKey);
      expect(nicknamesIn(logs.join())).toEqual([NICKNAME]);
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

describe('retour en jeu', () => {
  test.each(SLOTS)('%s garde sa place malgré trois coupures pendant son retour', async (slot) => {
    const game = await startGame();
    const { code, keys, room, clients } = game;
    clients[slot].play(0, 'DOUBLE');
    await clients[slot].sync();
    await clients[slot].drop();

    for (let attempt = 0; attempt < 3; attempt++) {
      const reserved = await reserveSeat(code, keys[slot]);
      // Sans connexion ouverte, il est encore absent.
      room.tick(10_000);
      await (await SilentClient.open(reserved)).drop();
    }

    const back = await comeBack(game, slot);
    expect(back.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: bySlot(
        slot,
        player({ hasPlayed: true, absenceSecondsLeft: 45 }),
        player({ mustPlay: true }),
      ),
      rounds: [],
    });
    expect(back.privateViews).toStrictEqual([privateView(slot, { hand: without('DOUBLE') })]);
    room.tick(1_000);
    await back.sync();
    expect(back.state.secondsLeft).toBe(44);
    expect(back.state.players[slot].absenceSecondsLeft).toBe(45);
  });

  test("une coupure pendant la première entrée de l'invité ne lui fait pas perdre sa place", async () => {
    const game = await startWaiting();
    await (await openSilently(game.code, game.keys.PLAYER_2)).drop();
    game.room.tick(10_000);

    const guest = await comeBack(game, 'PLAYER_2');
    expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
    expect(guest.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: {
        PLAYER_1: player({ mustPlay: true }),
        PLAYER_2: player({ mustPlay: true, absenceSecondsLeft: 65 }),
      },
      rounds: [],
    });
  });

  // 1001 : page rechargée ou onglet fermé. 1000 : fermeture normale. Seul 4000 est un départ.
  describe.each([1000, 1001])('connexion fermée avec %i', (closingCode) => {
    test.each(SLOTS)('%s est absent en pleine partie, puis reprend sa place', async (slot) => {
      const game = await startGame();
      const { code, keys, room, clients } = game;
      const opponent = clients[opponentOf(slot)];
      const connection = await RawConnection.open(await reserveSeat(code, keys[slot]));
      await disconnected(code, clients[slot].room.sessionId);

      const onLeave = vi.spyOn(room, 'onLeave');
      connection.close(closingCode);
      await disconnected(code, connection.sessionId);
      expect(onLeave.mock.lastCall?.[1]).toBe(closingCode);

      room.tick(10_000);
      await opponent.sync();
      const state = (isConnected: boolean) => ({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: bySlot(
          slot,
          player({ mustPlay: true, isConnected, absenceSecondsLeft: 65 }),
          player({ mustPlay: true }),
        ),
        rounds: [],
      });
      expect(opponent.state).toStrictEqual(state(false));

      const back = await comeBack(game, slot);
      expect(back.state).toStrictEqual(state(true));
      expect(back.privateViews).toStrictEqual([privateView(slot)]);
    });

    test('le créateur en attente garde son salon et sa place', async () => {
      const game = await startWaiting();
      const { code, keys, room, host } = game;
      const connection = await RawConnection.open(await reserveSeat(code, keys.PLAYER_1));
      await disconnected(code, host.room.sessionId);

      const onLeave = vi.spyOn(room, 'onLeave');
      connection.close(closingCode);
      await disconnected(code, connection.sessionId);
      expect(onLeave.mock.lastCall?.[1]).toBe(closingCode);
      expect(room.state.players.PLAYER_1.isConnected).toBe(false);
      room.tick(MINUTE);
      expect(await isOpen(code)).toBe(true);

      const back = await comeBack(game, 'PLAYER_1');
      expect(back.state.phase).toBe('WAITING');
      expect(back.state.players.PLAYER_1).toStrictEqual(player({}));
      expect(back.privateViews).toStrictEqual([privateView('PLAYER_1')]);
    });
  });

  test.each(SLOTS)(
    'le socket de %s est détruit pendant que le serveur envoie, puis il revient',
    async (slot) => {
      const game = await startGame();
      const { code, keys, room, clients } = game;
      const connection = await RawConnection.open(await reserveSeat(code, keys[slot]));
      await disconnected(code, clients[slot].room.sessionId);
      const onLeave = vi.spyOn(room, 'onLeave');

      connection.destroy();
      // Le serveur ne l'a pas encore remarqué : il envoie la révélation et une nouvelle main.
      room.tick(45_000);
      room.tick(1_000);
      expect(onLeave).not.toHaveBeenCalled();
      await disconnected(code, connection.sessionId);
      expect(onLeave.mock.lastCall?.[1]).toBe(CloseCode.ABNORMAL_CLOSURE);
      expect(logs).toEqual([]);

      room.tick(10_000);
      const back = await comeBack(game, slot);
      expect(back.state).toStrictEqual({
        phase: 'REVEALING',
        secondsLeft: 3,
        players: bySlot(
          slot,
          player({ hasPlayed: true, absenceSecondsLeft: 65 }),
          player({ hasPlayed: true }),
        ),
        rounds: [],
        revealedRound: {
          PLAYER_1: { card: 'REMOVAL', finalValue: 1, isPowerCancelled: false },
          PLAYER_2: { card: 'REMOVAL', finalValue: 1, isPowerCancelled: false },
          winner: 'DRAW',
          reason: 'TIE',
          points: 0,
        },
      });
      expect(back.privateViews).toStrictEqual([
        privateView(slot, { hand: without('REMOVAL'), isCardRandom: true }),
      ]);
    },
  );

  describe.each(SLOTS)('carte de %s tirée au hasard, puis retour', (slot) => {
    test.each<[string, boolean]>([
      ['pendant la révélation', false],
      ["pendant que l'adversaire la voit grâce à REVEAL", true],
    ])('%s : il en est prévenu à nouveau, lui seul', async (_, isSeen) => {
      const game = await startGame();
      const { room, clients, settle } = game;
      const opponent = clients[opponentOf(slot)];
      const cards = bySlot<Card>(slot, 'BOOST', isSeen ? 'REVEAL' : 'DOUBLE');
      await playRounds(game, [[cards.PLAYER_1, cards.PLAYER_2]]);
      if (!isSeen) {
        opponent.play(1, 'CANCEL');
        await settle();
      }
      room.tick(45_000);
      await settle();
      expect(opponent.state.phase).toBe(isSeen ? 'PLAYING' : 'REVEALING');

      await clients[slot].drop();
      room.tick(10_000);
      await opponent.sync();
      opponent.takeNews();
      const back = await comeBack(game, slot);
      expect(back.privateViews).toStrictEqual([
        privateView(slot, {
          hand: without('REMOVAL', 'BOOST'),
          playedCard: isSeen ? 'REMOVAL' : null,
          isCardRandom: true,
        }),
      ]);

      // Un seul changement chez l'adversaire : la présence.
      await opponent.sync();
      const { shared, views } = opponent.takeNews();
      expect(shared).toHaveLength(1);
      expect(views).toEqual([]);
      expect(opponent.privateViews.some(({ isCardRandom }) => isCardRandom)).toBe(false);
    });

    test('à la manche suivante, il ne reçoit plus rien à ce sujet', async () => {
      const game = await startGame();
      const { room, clients } = game;
      room.tick(45_000);
      await clients[slot].sync();
      expect(clients[slot].privateViews.at(-1)?.isCardRandom).toBe(true);
      room.tick(4_000);
      await clients[slot].drop();

      const back = await comeBack(game, slot);
      expect(back.state.phase).toBe('PLAYING');
      expect(back.privateViews).toStrictEqual([privateView(slot, { hand: without('REMOVAL') })]);
    });
  });

  interface Moment {
    moment: string;
    /** Manche déjà jouée. Partout, la carte du joueur qui revient, puis celle de l'adversaire. */
    firstRound?: [Card, Card];
    /** Cartes posées ensuite, dans l'ordre. */
    then: { own?: Card; other?: Card };
    phase?: 'PLAYING' | 'REVEALING';
    rounds?: [Card | 'HIDDEN', Card | 'HIDDEN'][];
    revealed?: (slot: PlayerSlot) => RevealedRound;
    own: Partial<PlayerView>;
    other: Partial<PlayerView>;
    view: Partial<PrivateView>;
  }
  const moments: Moment[] = [
    {
      moment: 'après avoir posé sa carte',
      then: { own: 'DOUBLE' },
      own: { hasPlayed: true },
      other: { mustPlay: true },
      view: { hand: without('DOUBLE') },
    },
    {
      moment: 'avec un +2',
      firstRound: ['BOOST', 'BOOST'],
      then: {},
      rounds: [['HIDDEN', 'HIDDEN']],
      own: { mustPlay: true },
      other: { mustPlay: true },
      view: { hand: without('BOOST'), hasBoost: true },
    },
    {
      moment: "pendant l'attente après son REVEAL",
      firstRound: ['REVEAL', 'BOOST'],
      then: {},
      rounds: [['HIDDEN', 'BOOST']],
      own: {},
      other: { score: 1, mustPlay: true },
      view: { hand: without('REVEAL') },
    },
    {
      moment: 'pendant son choix après son REVEAL',
      firstRound: ['REVEAL', 'BOOST'],
      then: { other: 'DOUBLE' },
      rounds: [['HIDDEN', 'BOOST']],
      own: { mustPlay: true },
      other: { score: 1, hasPlayed: true },
      view: { hand: without('REVEAL'), opponentCard: 'DOUBLE' },
    },
    {
      moment: 'pendant que l’adversaire voit sa carte',
      firstRound: ['BOOST', 'REVEAL'],
      then: { own: 'DOUBLE' },
      rounds: [['BOOST', 'HIDDEN']],
      own: { score: 1, hasPlayed: true },
      other: { mustPlay: true },
      view: { hand: without('BOOST', 'DOUBLE'), playedCard: 'DOUBLE' },
    },
    {
      moment: 'pendant la révélation',
      then: { own: 'CANCEL', other: 'DOUBLE' },
      phase: 'REVEALING',
      revealed: (slot) => ({
        ...bySlot(
          slot,
          { card: 'CANCEL', finalValue: 5, isPowerCancelled: false },
          { card: 'DOUBLE', finalValue: 4, isPowerCancelled: true },
        ),
        winner: slot,
        reason: 'HIGHEST_VALUE',
        points: 1,
      }),
      own: { score: 1, hasPlayed: true },
      other: { hasPlayed: true },
      view: { hand: without('CANCEL') },
    },
  ];

  describe.each(moments)('$moment', ({ firstRound, then, rounds = [], revealed, ...expected }) => {
    test.each(SLOTS)('%s retrouve tout, et son adversaire ne reçoit rien de plus', async (slot) => {
      const game = await startGame();
      const { room, clients, settle } = game;
      const opponent = clients[opponentOf(slot)];
      if (firstRound !== undefined) {
        const cards = bySlot(slot, ...firstRound);
        await playRounds(game, [[cards.PLAYER_1, cards.PLAYER_2]]);
      }
      const round = rounds.length;
      if (then.own !== undefined) {
        clients[slot].play(round, then.own);
        await settle();
      }
      if (then.other !== undefined) {
        opponent.play(round, then.other);
        await settle();
      }

      room.tick(1_000);
      await clients[slot].drop();
      room.tick(10_000);
      await opponent.sync();
      opponent.takeNews();
      const back = await comeBack(game, slot);
      await opponent.sync();

      const secondsLeft = expected.phase === 'REVEALING' ? 3 : 44;
      const state = {
        phase: expected.phase ?? 'PLAYING',
        secondsLeft,
        players: bySlot(
          slot,
          player({ ...expected.own, absenceSecondsLeft: 65 }),
          player(expected.other),
        ),
        rounds: rounds.map((cards) => bySlot<Card | 'HIDDEN'>(slot, ...cards)),
        ...(revealed && { revealedRound: revealed(slot) }),
      };
      expect(back.state).toStrictEqual(state);
      expect(back.privateViews).toStrictEqual([privateView(slot, expected.view)]);

      // Un seul changement chez l'adversaire : la présence.
      expect(opponent.state).toStrictEqual(state);
      const { shared, views } = opponent.takeNews();
      expect(shared).toHaveLength(1);
      expect(cardsIn(...shared)).toEqual([]);
      expect(views).toEqual([]);

      // Le minuteur reprend, et l'absence ne baisse plus.
      room.tick(1_000);
      await back.sync();
      expect(back.state).toStrictEqual({ ...state, secondsLeft: secondsLeft - 1 });
    });
  });

  test.each(SLOTS)(
    'une connexion plus récente de %s remplace l’ancienne, sans absence',
    async (slot) => {
      const game = await startGame();
      const { room, clients } = game;
      const old = clients[slot];
      const opponent = clients[opponentOf(slot)];
      const presences: boolean[] = [];
      opponent.room.onStateChange(() => {
        presences.push(opponent.state.players[slot].isConnected);
      });

      const closed = closeCode(old);
      const current = await comeBack(game, slot);
      expect(await closed).toBe(SEAT_REPLACED_CODE);
      await disconnected(game.code, old.room.sessionId);
      const frameCount = old.recorder.frames.length;

      current.play(0, 'CANCEL');
      await current.sync();
      opponent.play(0, 'DOUBLE');
      await settleBoth(opponent, current);
      room.tick(4_000);
      await settleBoth(opponent, current);

      expect(opponent.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: bySlot(slot, player({ score: 1, mustPlay: true }), player({ mustPlay: true })),
        rounds: [bySlot(slot, 'CANCEL', 'HIDDEN')],
      });
      expect(presences).toContain(true);
      expect(presences).not.toContain(false);
      expect(old.recorder.frames).toHaveLength(frameCount);
    },
  );

  test.each(SLOTS)(
    'une connexion remplacée de %s mais figée ne peut ni jouer, ni partir, ni voir une main',
    async (slot) => {
      const game = await startGame();
      const { code, room, clients } = game;
      const old = clients[slot];
      freeze(room, old);
      const current = await comeBack(game, slot);
      await old.sync();
      old.takeNews();

      old.play(0, 'DOUBLE');
      await old.sync();
      await current.sync();
      expect(current.state.players[slot].hasPlayed).toBe(false);
      current.play(0, 'CANCEL');
      await current.sync();
      await old.sync();
      expect(old.takeNews().views).toEqual([]);

      void old.room.leave();
      await disconnected(code, old.room.sessionId);
      await current.sync();
      expect(current.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: bySlot(slot, player({ hasPlayed: true }), player({ mustPlay: true })),
        rounds: [],
      });
    },
  );

  test.each(SLOTS)(
    '%s revient juste avant ses 75 secondes, et la partie continue',
    async (slot) => {
      const game = await startGame();
      const { room, clients } = game;
      await clients[slot].drop();
      room.wait(74_999);
      const back = await comeBack(game, slot);
      room.tick(2_000);
      await back.sync();

      expect(back.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 43,
        players: bySlot(
          slot,
          player({ mustPlay: true, absenceSecondsLeft: 1 }),
          player({ mustPlay: true }),
        ),
        rounds: [],
      });
    },
  );

  test.each(SLOTS)('%s revient à 75 secondes pile, et a déjà perdu', async (slot) => {
    const game = await startGame();
    await game.clients[slot].drop();
    game.room.wait(75_000);
    const back = await comeBack(game, slot);

    expect(back.state).toStrictEqual({
      phase: 'FINISHED',
      secondsLeft: 0,
      players: bySlot(slot, player({ isConnected: false, absenceSecondsLeft: 0 }), player({})),
      rounds: [],
      result: { winner: opponentOf(slot), reason: 'DISCONNECTION' },
    });
  });

  test.each(SLOTS)(
    'deux absents : %s revient juste avant 30 secondes, et la partie continue',
    async (slot) => {
      const game = await startGame();
      await game.host.drop();
      await game.guest.drop();
      game.room.wait(29_999);
      const back = await comeBack(game, slot);
      game.room.tick(1_000);
      await back.sync();

      expect(back.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: bySlot(
          slot,
          player({ mustPlay: true, absenceSecondsLeft: 46 }),
          player({ mustPlay: true, isConnected: false, absenceSecondsLeft: 45 }),
        ),
        rounds: [],
      });
    },
  );

  test('deux absents pendant 30 secondes : chacun revient voir la partie annulée', async () => {
    const game = await startGame();
    await game.host.drop();
    await game.guest.drop();
    game.room.wait(30_000);

    for (const slot of SLOTS) {
      const back = await comeBack(game, slot);
      const absent = player({ isConnected: false, absenceSecondsLeft: 45 });
      expect(back.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: { PLAYER_1: absent, PLAYER_2: absent },
        rounds: [],
        result: { winner: 'NONE', reason: 'BOTH_ABSENT' },
      });
      expect(back.privateViews).toStrictEqual([privateView(slot)]);
    }
  });

  const normalEnds: {
    rounds: [Card, Card][];
    scores: [number, number];
    settled: [Card | 'HIDDEN', Card | 'HIDDEN'][];
    hands: [Card[], Card[]];
    result: GameResult;
  }[] = [
    {
      rounds: [['BEATER', 'REMOVAL']],
      // La partie est gagnée sans marquer de point.
      scores: [0, 0],
      settled: [['HIDDEN', 'REMOVAL']],
      hands: [without('BEATER'), without('REMOVAL')],
      result: { winner: 'PLAYER_2', reason: 'REMOVAL' },
    },
    {
      rounds: [
        ['DOUBLE', 'REVEAL'],
        ['CANCEL', 'REVERSE'],
        ['BEATER', 'DOUBLE'],
      ],
      scores: [4, 0],
      settled: [
        ['DOUBLE', 'HIDDEN'],
        ['CANCEL', 'HIDDEN'],
        ['BEATER', 'HIDDEN'],
      ],
      hands: [without('DOUBLE', 'CANCEL', 'BEATER'), without('REVEAL', 'REVERSE', 'DOUBLE')],
      result: { winner: 'PLAYER_1', reason: 'SCORE' },
    },
    {
      rounds: [
        ['REMOVAL', 'REMOVAL'],
        ['REVEAL', 'REVEAL'],
        ['REVERSE', 'REVERSE'],
        ['BEATER', 'BEATER'],
        ['CANCEL', 'DOUBLE'],
        ['BOOST', 'CANCEL'],
        ['DOUBLE', 'BOOST'],
      ],
      scores: [2, 1],
      settled: [
        ['HIDDEN', 'HIDDEN'],
        ['HIDDEN', 'HIDDEN'],
        ['HIDDEN', 'HIDDEN'],
        ['HIDDEN', 'HIDDEN'],
        ['CANCEL', 'HIDDEN'],
        ['BOOST', 'HIDDEN'],
        ['HIDDEN', 'BOOST'],
      ],
      hands: [[], []],
      result: { winner: 'PLAYER_1', reason: 'NO_CARDS_LEFT' },
    },
  ];

  describe.each(normalEnds)('après la fin $result.reason', (end) => {
    test.each(SLOTS)('%s revient voir le résultat, sans carte recachée', async (slot) => {
      const game = await startGame();
      const { clients } = game;
      const opponent = clients[opponentOf(slot)];
      await playRounds(game, end.rounds);
      await clients[slot].drop();
      await opponent.sync();
      opponent.takeNews();

      const back = await comeBack(game, slot);
      await opponent.sync();
      expect(back.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: {
          PLAYER_1: player({ score: end.scores[0] }),
          PLAYER_2: player({ score: end.scores[1] }),
        },
        rounds: end.settled.map(([PLAYER_1, PLAYER_2]) => ({ PLAYER_1, PLAYER_2 })),
        result: end.result,
      });
      const visible = end.settled.flat();
      expect(cardsIn(...back.takeNews().shared)).toEqual(
        CARDS.filter((card) => visible.includes(card)),
      );
      const hand = end.hands[slot === 'PLAYER_1' ? 0 : 1];
      expect(back.privateViews).toStrictEqual([privateView(slot, { hand })]);
      expect(opponent.takeNews()).toEqual({ shared: [], views: [] });
    });
  });

  describe.each(SLOTS)('après la fin, %s revient', (slot) => {
    test.each([
      ['sa carte posée', slot],
      ['la carte posée par son adversaire', opponentOf(slot)],
    ])('%s n’a jamais été révélée : elle reste secrète', async (_, author) => {
      const game = await startGame();
      const { room, clients, settle } = game;
      const opponent = clients[opponentOf(slot)];
      const cards = bySlot<Card>(slot, 'CANCEL', 'DOUBLE');
      await playRounds(game, [[cards.PLAYER_1, cards.PLAYER_2]]);
      clients[author].play(1, 'BEATER');
      await settle();
      expect(opponent.state.players[author].hasPlayed).toBe(true);
      await clients[slot].drop();
      room.tick(75_000);
      await opponent.sync();
      opponent.takeNews();

      const back = await comeBack(game, slot);
      await opponent.sync();
      expect(back.state).toStrictEqual({
        phase: 'FINISHED',
        secondsLeft: 0,
        players: bySlot(
          slot,
          player({ score: 1, isConnected: false, absenceSecondsLeft: 0 }),
          player({}),
        ),
        rounds: [bySlot(slot, 'CANCEL', 'HIDDEN')],
        result: { winner: opponentOf(slot), reason: 'DISCONNECTION' },
      });
      expect(cardsIn(...back.takeNews().shared)).toEqual(['CANCEL']);
      expect(back.privateViews).toStrictEqual([privateView(slot, { hand: without('CANCEL') })]);
      expect(opponent.takeNews()).toEqual({ shared: [], views: [] });
    });
  });
});

describe("attente d'un adversaire", () => {
  test("l'invité attend le créateur coupé, et la partie commence à son retour", async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    game.room.tick(100_000);
    await guest.sync();

    expect(guest.state).toStrictEqual({
      phase: 'WAITING',
      secondsLeft: 0,
      players: { PLAYER_1: player({ isConnected: false }), PLAYER_2: player({}) },
      rounds: [],
    });
    expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
    expect(cardsIn(...guest.takeNews().shared)).toEqual([]);

    const host = await comeBack(game, 'PLAYER_1');
    await guest.sync();
    const started = {
      phase: 'PLAYING',
      secondsLeft: 45,
      players: { PLAYER_1: player({ mustPlay: true }), PLAYER_2: player({ mustPlay: true }) },
      rounds: [],
    };
    expect(host.state).toStrictEqual(started);
    expect(guest.state).toStrictEqual(started);
    expect(host.privateViews).toStrictEqual([privateView('PLAYER_1')]);
    expect(cardsIn(...guest.takeNews().shared, ...host.takeNews().shared)).toEqual([]);
  });

  test("une carte envoyée par l'invité en attente est ignorée", async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    guest.play(0, 'DOUBLE');
    await guest.sync();
    await comeBack(game, 'PLAYER_1');
    await guest.sync();

    expect(guest.state.players.PLAYER_2).toStrictEqual(player({ mustPlay: true }));
    expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
  });

  test('un départ simple du créateur ferme le salon aussitôt', async () => {
    const { code, host } = await startWaiting();
    expect(await host.room.leave()).toBe(CloseCode.CONSENTED);
    await expectClosed(code);
  });

  test('un départ du créateur après un retour ferme le salon aussitôt', async () => {
    const game = await startWaiting();
    await game.host.drop();
    game.room.tick(MINUTE);
    const host = await comeBack(game, 'PLAYER_1');
    expect(await host.room.leave()).toBe(CloseCode.CONSENTED);
    await expectClosed(game.code, game.keys.PLAYER_1);
  });

  test("le départ d'une ancienne connexion figée du créateur ne ferme pas le salon", async () => {
    const game = await startWaiting();
    freeze(game.room, game.host);
    const host = await comeBack(game, 'PLAYER_1');
    void game.host.room.leave();
    await disconnected(game.code, game.host.room.sessionId);

    expect(await isOpen(game.code)).toBe(true);
    await host.sync();
    expect(host.state.players.PLAYER_1.isConnected).toBe(true);
  });

  test('un salon en cours de fermeture refuse une place déjà réservée', async () => {
    const game = await startWaiting();
    // Une ancienne connexion figée et une place réservée retardent la fin du salon.
    freeze(game.room, game.host);
    const host = await comeBack(game, 'PLAYER_1');
    const { recorder, reservation } = await reserveSeat(game.code);
    await host.room.leave();
    expect(matchMaker.getLocalRoomById(game.code)).toBeDefined();

    const error = await refusal(recorder.consumeSeatReservation(reservation));
    expect(error).toMatchObject({ code: ErrorCode.MATCHMAKE_EXPIRED, message: 'Partie fermée.' });
    expect(recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
    await expectClosed(game.code);
  });

  test('le salon du créateur coupé est gardé 6 minutes pile', async () => {
    const { code, host, room } = await startWaiting();
    // Connecté, il peut attendre sans limite.
    room.tick(60 * MINUTE);
    await host.drop();
    room.tick(6 * MINUTE - 1);
    expect(await isOpen(code)).toBe(true);
    room.tick(1);
    await expectClosed(code);
  });

  test('les 6 minutes repartent de zéro à chaque coupure du créateur', async () => {
    const game = await startWaiting();
    await game.host.drop();
    game.room.tick(5 * MINUTE);
    const host = await comeBack(game, 'PLAYER_1');
    await host.drop();
    game.room.tick(6 * MINUTE - 1);
    expect(await isOpen(game.code)).toBe(true);
    game.room.tick(1);
    await expectClosed(game.code);
  });

  test("l'invité présent ne prolonge pas les 6 minutes, et il est prévenu", async () => {
    const game = await startWaiting();
    await game.host.drop();
    game.room.tick(5 * MINUTE);
    const guest = await comeBack(game, 'PLAYER_2');
    const closed = closeCode(guest);
    game.room.tick(MINUTE - 1);
    expect(await isOpen(game.code)).toBe(true);
    game.room.tick(1);

    expect(await closed).toBe(ROOM_CLOSED_CODE);
    await expectClosed(game.code, game.keys.PLAYER_2);
  });

  test("les arrivées et les coupures de l'invité ne relancent pas les 6 minutes", async () => {
    const game = await startWaiting();
    await game.host.drop();
    for (let visit = 0; visit < 3; visit++) {
      const guest = await comeBack(game, 'PLAYER_2');
      game.room.tick(MINUTE);
      await guest.drop();
      game.room.tick(MINUTE / 2);
    }
    game.room.tick(1.5 * MINUTE - 1);
    expect(await isOpen(game.code)).toBe(true);
    game.room.tick(1);
    await expectClosed(game.code);
  });

  test('le créateur revient juste avant 6 minutes : la partie commence et reste ouverte', async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    game.room.wait(6 * MINUTE - 1);
    await comeBack(game, 'PLAYER_1');
    game.room.tick(1_000);
    await guest.sync();

    expect(await isOpen(game.code)).toBe(true);
    expect(guest.state).toMatchObject({ phase: 'PLAYING', secondsLeft: 44 });
  });

  test('le créateur revient à 6 minutes pile : il est refusé et le salon se ferme', async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    const closed = closeCode(guest);
    game.room.wait(6 * MINUTE);

    // Selon l'instant du battement, le refus arrive avant ou pendant la fermeture.
    const { error, recorder } = await failToJoin(game.code, { seatKey: game.keys.PLAYER_1 });
    const { code } = error as { code: number };
    expect([
      ErrorCode.MATCHMAKE_INVALID_ROOM_ID,
      ErrorCode.MATCHMAKE_EXPIRED,
      ROOM_CLOSED_CODE,
    ]).toContain(code);
    expect(recorder.messages).toEqual([]);
    expect(await closed).toBe(ROOM_CLOSED_CODE);
    await expectClosed(game.code);
  });

  test.each(SLOTS)(
    'les deux sont coupés avant le début, et %s revient en premier',
    async (first) => {
      const game = await startWaiting();
      await game.host.drop();
      await (await comeBack(game, 'PLAYER_2')).drop();
      game.room.tick(MINUTE);

      const second = opponentOf(first);
      const firstBack = await comeBack(game, first);
      expect(firstBack.state).toStrictEqual({
        phase: 'WAITING',
        secondsLeft: 0,
        // La place de l'invité est libérée, celle du créateur lui est gardée.
        players: bySlot(
          first,
          player({}),
          second === 'PLAYER_2' ? FREE_SEAT : player({ isConnected: false }),
        ),
        rounds: [],
      });
      const secondBack = await comeBack(game, second);
      await firstBack.sync();

      expect(firstBack.privateViews).toStrictEqual([privateView(first)]);
      expect(secondBack.privateViews).toStrictEqual([privateView(second)]);
      expect(firstBack.state).toStrictEqual({
        phase: 'PLAYING',
        secondsLeft: 45,
        players: { PLAYER_1: player({ mustPlay: true }), PLAYER_2: player({ mustPlay: true }) },
        rounds: [],
      });
    },
  );

  const guestExits: [string, (guest: TestClient) => Promise<unknown>][] = [
    ['coupé', (guest) => guest.drop()],
    ['parti', (guest) => guest.room.leave()],
  ];

  test.each(guestExits)("l'invité %s avant le début peut reprendre sa place", async (_, exit) => {
    const game = await startWaiting();
    await game.host.drop();
    await exit(await comeBack(game, 'PLAYER_2'));

    expect(await isOpen(game.code)).toBe(true);
    expect(game.room.state.players.PLAYER_2.isConnected).toBe(false);
    game.room.tick(MINUTE);
    const guest = await comeBack(game, 'PLAYER_2');
    expect(guest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
    expect(guest.state.players.PLAYER_2).toStrictEqual(player({}));
  });

  test.each(guestExits)(
    "un autre joueur prend la place de l'invité %s, qui est alors refusé",
    async (_, exit) => {
      const game = await startWaiting();
      await game.host.drop();
      await exit(await comeBack(game, 'PLAYER_2'));
      const newGuest = await joinGame(game.code);
      expect(newGuest.privateViews).toStrictEqual([privateView('PLAYER_2')]);
      expect(newGuest.state.phase).toBe('WAITING');

      const { error } = await failToJoin(game.code, { seatKey: game.keys.PLAYER_2 });
      expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
      await comeBack(game, 'PLAYER_1');
      await newGuest.sync();
      expect(newGuest.state.phase).toBe('PLAYING');
    },
  );

  test("un tiers est refusé pendant que l'invité attend, sans prolonger le délai", async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    game.room.tick(5 * MINUTE);
    await guest.sync();
    guest.takeNews();

    const { error, recorder } = await failToJoin(game.code, { seatKey: newSeatKey() });
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    expect(recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
    await guest.sync();
    expect(guest.takeNews()).toEqual({ shared: [], views: [] });

    game.room.tick(MINUTE - 1);
    expect(await isOpen(game.code)).toBe(true);
    game.room.tick(1);
    await expectClosed(game.code);
  });

  test("le créateur revient sans l'invité, puis part : le salon se ferme aussitôt", async () => {
    const game = await startWaiting();
    await game.host.drop();
    await (await comeBack(game, 'PLAYER_2')).drop();
    const host = await comeBack(game, 'PLAYER_1');
    await host.room.leave();
    await expectClosed(game.code, game.keys.PLAYER_2);
  });

  test.each<[string, number, GameResult]>([
    ['aussitôt : partie annulée', 0, { winner: 'NONE', reason: 'EARLY_LEAVE' }],
    ['après 3 secondes : il perd', 3_000, { winner: 'PLAYER_2', reason: 'FORFEIT' }],
  ])("le créateur revient devant l'invité, puis part %s", async (_, ms, result) => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    // L'attente ne compte pas dans les 3 secondes.
    game.room.tick(MINUTE);
    const host = await comeBack(game, 'PLAYER_1');
    game.room.wait(ms);
    await host.room.leave();
    await guest.sync();
    expect(guest.state).toMatchObject({ phase: 'FINISHED', result });
  });

  test("l'invité en attente se reconnecte avant la fin de son ancienne connexion", async () => {
    const game = await startWaiting();
    await game.host.drop();
    const old = await comeBack(game, 'PLAYER_2');
    const closed = closeCode(old);
    const guest = await comeBack(game, 'PLAYER_2');
    expect(await closed).toBe(SEAT_REPLACED_CODE);
    await disconnected(game.code, old.room.sessionId);

    await guest.sync();
    expect(guest.state.players.PLAYER_2.isConnected).toBe(true);
    const { error } = await failToJoin(game.code, { seatKey: newSeatKey() });
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
  });

  test('un créateur revenu sans confirmer lance la partie, puis garde sa place', async () => {
    const game = await startWaiting();
    await game.host.drop();
    const guest = await comeBack(game, 'PLAYER_2');
    const silent = await openSilently(game.code, game.keys.PLAYER_1);
    await guest.sync();
    expect(guest.state.phase).toBe('PLAYING');

    await silent.drop();
    game.room.tick(10_000);
    const host = await comeBack(game, 'PLAYER_1');
    expect(host.privateViews).toStrictEqual([privateView('PLAYER_1')]);
    expect(host.state).toStrictEqual({
      phase: 'PLAYING',
      secondsLeft: 45,
      players: {
        PLAYER_1: player({ mustPlay: true, absenceSecondsLeft: 65 }),
        PLAYER_2: player({ mustPlay: true }),
      },
      rounds: [],
    });
  });
});

describe('fermeture du salon', () => {
  test('un salon jamais rejoint se ferme tout seul', async () => {
    const recorder = new RecordingClient();
    const response = await recorder.http.post(`/matchmake/create/${SHORT_ROOM}`, {
      body: withDefaults({ seatKey: newSeatKey() }),
    });
    const { roomId } = response.data as { roomId: string };
    expect(matchMaker.getLocalRoomById(roomId)).toBeDefined();
    await eventually(() => expect(matchMaker.getLocalRoomById(roomId)).toBeUndefined());
  });

  test('après la fin, un tiers est refusé, même si une place est vide', async () => {
    const { code, host } = await startGame();
    await host.room.leave();
    const { error, recorder } = await failToJoin(code, { seatKey: newSeatKey() });
    expect(error).toMatchObject({ code: ErrorCode.AUTH_FAILED });
    expect(recorder.frames.map(([frameCode]) => frameCode)).toEqual([Protocol.ERROR]);
  });

  test('un retour après la fin relance les 75 secondes', async () => {
    const game = await startGame();
    await game.host.room.leave();
    await game.guest.drop();
    game.room.tick(74_999);
    await (await comeBack(game, 'PLAYER_2')).drop();
    game.room.tick(74_999);
    expect(await isOpen(game.code)).toBe(true);
    game.room.tick(1);
    await expectClosed(game.code, game.keys.PLAYER_2);
  });

  test.each([
    ['30 secondes pile', 30_000],
    ['un seul saut de 100 secondes', 100_000],
  ])('après une annulation en %s, le salon est gardé 75 secondes', async (_, absenceMs) => {
    const { code, room, host, guest } = await startGame();
    await host.drop();
    await guest.drop();
    room.tick(absenceMs);
    expect(room.state.result?.reason).toBe('BOTH_ABSENT');
    room.tick(74_999);
    expect(await isOpen(code)).toBe(true);
    room.tick(1);
    await expectClosed(code);
  });

  test('même avec une partie en erreur, un salon vide se ferme après 6 minutes', async () => {
    const { code, room, host, guest } = await startGame();
    room.isBroken = true;
    expect(() => room.tick(45_000)).toThrow('panne simulée');
    // Du temps passe, pour que chaque coupure rencontre aussi l'erreur.
    room.wait(1);
    await host.drop();
    room.wait(1);
    await guest.drop();
    expect(logs.join()).toContain('onLeave : panne simulée');

    expect(() => room.tick(6 * MINUTE - 1)).toThrow('panne simulée');
    expect(await isOpen(code)).toBe(true);
    expect(() => room.tick(1)).toThrow('panne simulée');
    await expectClosed(code);
  });
});
