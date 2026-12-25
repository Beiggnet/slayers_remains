import { Client, CloseCode, ErrorCode, type Room } from '@colyseus/sdk';
import {
  GAME_ROOM,
  type GameView,
  type JoinGameOptions,
  PLAY_CARD,
  type PlayCardMessage,
  PRIVATE_VIEW,
  type PrivateView,
  ROOM_CLOSED_CODE,
  SEAT_REPLACED_CODE,
} from '@slayers-remains/shared';

export type ConnectFailure = 'NOT_FOUND' | 'REFUSED' | 'UNREACHABLE';

export class ConnectError extends Error {
  readonly failure: ConnectFailure;

  // Ne garde pas l'erreur d'origine : seule la raison est utile, et rien d'autre ne peut fuiter.
  constructor(failure: ConnectFailure) {
    super(failure);
    this.name = 'ConnectError';
    this.failure = failure;
  }
}

export type CloseReason = 'REPLACED' | 'ROOM_CLOSED' | 'LEFT' | 'LOST';

export interface RoomEvents {
  onGame(game: GameView): void;
  onPrivateView(view: PrivateView): void;
  onClose(reason: CloseReason): void;
}

export interface RoomLink {
  readonly code: string;
  /** Demande de pose. Le serveur ne répond pas à un refus. */
  play(message: PlayCardMessage): void;
  /** Départ volontaire : une partie commencée est perdue. */
  leave(): void;
}

/** Une connexion ratée est toujours rejetée avec une ConnectError. */
export interface GameConnector {
  create(options: JoinGameOptions, events: RoomEvents, signal: AbortSignal): Promise<RoomLink>;
  join(
    code: string,
    options: JoinGameOptions,
    events: RoomEvents,
    signal: AbortSignal,
  ): Promise<RoomLink>;
}

/** L'état reconstruit par le SDK. Seule sa copie sort de ce fichier. */
interface SyncedState {
  toJSON(): unknown;
}
type GameRoom = Room<unknown, SyncedState>;

/** Limite pour toute l'ouverture d'une connexion : la requête, puis le WebSocket. */
const OPEN_TIMEOUT_MS = 10_000;
/** Délai entre deux contrôles de la connexion. Une réponse doit arriver avant le contrôle suivant. */
const CHECK_MS = 5000;
/** Au-delà de ce retard, l'onglet était gelé : la réponse est peut-être arrivée sans être encore lue. */
const LATE_CHECK_MS = 1000;

export function createGameConnector(): GameConnector {
  return {
    create: (options, events, signal) =>
      connect((client) => client.create<SyncedState>(GAME_ROOM, options), events, signal),
    join: (code, options, events, signal) =>
      connect((client) => client.joinById<SyncedState>(code, options), events, signal),
  };
}

/** Le SDK n'a ni annulation ni délai limite. Un client sert pour une seule ouverture. */
class GameClient extends Client {
  private readonly request: AbortController;
  private openingRoom: Pick<Room, 'leave'> | null = null;

  constructor(signal: AbortSignal) {
    const request = new AbortController();
    super(`${window.location.origin}/colyseus`, {
      fetchFn: (url, init) =>
        fetch(url, { ...init, signal: AbortSignal.any([signal, request.signal]) }),
    });
    this.request = request;
  }

  /** Le SDK ne rend le salon qu'une fois entré : c'est le seul moyen de l'avoir avant. */
  protected override createRoom<T>(roomName: string) {
    const room = super.createRoom<T>(roomName);
    this.openingRoom = room;
    return room;
  }

  /**
   * Ferme vraiment le WebSocket : s'il aboutissait plus tard, il reprendrait la place à la connexion
   * suivante. Jamais leave() sans `false`, qui serait un départ volontaire.
   */
  abandon(): void {
    this.request.abort();
    void this.openingRoom?.leave(false);
  }
}

async function connect(
  open: (client: GameClient) => Promise<GameRoom>,
  events: RoomEvents,
  signal: AbortSignal,
): Promise<RoomLink> {
  const client = new GameClient(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      client.abandon();
      reject(new ConnectError('UNREACHABLE'));
    }, OPEN_TIMEOUT_MS);
  });

  let room: GameRoom;
  try {
    room = await Promise.race([open(client), timeout]);
  } catch (error) {
    throw new ConnectError(toFailure(error));
  } finally {
    clearTimeout(timer);
  }

  // La reprise du SDK ferait doublon avec celle de la session, qui utilise la clé de la place.
  room.reconnection.enabled = false;
  /** Une fois la connexion fermée ou déclarée perdue, plus rien de ce qu'elle envoie ne compte. */
  let isClosed = false;
  function close(reason: CloseReason): void {
    if (isClosed) return;
    isClosed = true;
    stopWatching();
    events.onClose(reason);
  }

  // Une copie, car le SDK modifie son état sur place et le vide au départ.
  room.onStateChange((state) => {
    if (!isClosed) events.onGame(state.toJSON() as GameView);
  });
  room.onMessage(PRIVATE_VIEW, (view: PrivateView) => {
    if (!isClosed) events.onPrivateView(view);
  });
  room.onLeave((code) => close(toCloseReason(code)));
  const stopWatching = watchConnection(room, () => {
    // Sans attendre la fermeture : sur une connexion muette, le navigateur la signale bien plus tard.
    close('LOST');
    // Jamais leave() sans `false` : ce serait un départ volontaire, donc une défaite.
    void room.leave(false);
  });

  return {
    code: room.roomId,
    play: (message) => room.send(PLAY_CARD, message),
    // Sans attendre : la réponse peut n'arriver qu'à la fermeture de la connexion.
    leave: () => {
      stopWatching();
      void room.leave();
    },
  };
}

/**
 * Le navigateur peut ne pas voir qu'une connexion est devenue muette. Appelle `onSilence` une fois si
 * un contrôle reste sans réponse, puis s'arrête. La fonction rendue arrête les contrôles.
 */
function watchConnection(room: GameRoom, onSilence: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let scheduledAt = 0;
  let isAnswered = true;
  let hasWaited = false;

  function schedule(): void {
    scheduledAt = Date.now();
    timer = setTimeout(check, CHECK_MS);
  }

  function check(): void {
    const isLate = Date.now() - scheduledAt > CHECK_MS + LATE_CHECK_MS;
    if (isAnswered) {
      isAnswered = false;
      hasWaited = false;
      // Sur une connexion qui se ferme, ping() ne fait rien : cela compte aussi comme un silence.
      room.ping(() => {
        isAnswered = true;
      });
    } else if (isLate && !hasWaited) {
      // Un seul délai de plus : dans un onglet en arrière-plan, tous les contrôles sont en retard.
      hasWaited = true;
    } else {
      onSilence();
      return;
    }
    schedule();
  }

  schedule();
  return () => clearTimeout(timer);
}

function toFailure(error: unknown): ConnectFailure {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === ErrorCode.MATCHMAKE_INVALID_ROOM_ID) return 'NOT_FOUND';
  if (code === ErrorCode.AUTH_FAILED) return 'REFUSED';
  return 'UNREACHABLE';
}

function toCloseReason(code: number): CloseReason {
  if (code === SEAT_REPLACED_CODE) return 'REPLACED';
  if (code === ROOM_CLOSED_CODE) return 'ROOM_CLOSED';
  if (code === CloseCode.CONSENTED) return 'LEFT';
  return 'LOST';
}
