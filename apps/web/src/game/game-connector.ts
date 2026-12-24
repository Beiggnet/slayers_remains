import { Client, CloseCode, ErrorCode, type Room } from '@colyseus/sdk';
import {
  GAME_ROOM,
  type GameView,
  type JoinGameOptions,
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
  /** Départ volontaire : une partie commencée est perdue. */
  leave(): void;
}

/** Une connexion ratée est toujours rejetée avec une ConnectError. */
export interface GameConnector {
  create(seatKey: string, events: RoomEvents, signal: AbortSignal): Promise<RoomLink>;
  join(code: string, seatKey: string, events: RoomEvents, signal: AbortSignal): Promise<RoomLink>;
}

/** L'état reconstruit par le SDK. Seule sa copie sort de ce fichier. */
interface SyncedState {
  toJSON(): unknown;
}
type GameRoom = Room<unknown, SyncedState>;

const REQUEST_TIMEOUT_MS = 10_000;

export function createGameConnector(): GameConnector {
  return {
    create: (seatKey, events, signal) => {
      const options: JoinGameOptions = { seatKey };
      return connect(() => createClient(signal).create<SyncedState>(GAME_ROOM, options), events);
    },
    join: (code, seatKey, events, signal) => {
      const options: JoinGameOptions = { seatKey };
      return connect(() => createClient(signal).joinById<SyncedState>(code, options), events);
    },
  };
}

function createClient(signal: AbortSignal): Client {
  return new Client(`${window.location.origin}/colyseus`, {
    // Le SDK n'a ni annulation ni délai limite pour ses requêtes.
    fetchFn: (url, init) =>
      fetch(url, {
        ...init,
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      }),
  });
}

async function connect(open: () => Promise<GameRoom>, events: RoomEvents): Promise<RoomLink> {
  let room: GameRoom;
  try {
    room = await open();
  } catch (error) {
    throw new ConnectError(toFailure(error));
  }

  // La reprise du SDK ferait doublon avec celle de la session, qui utilise la clé de la place.
  room.reconnection.enabled = false;
  // Une copie, car le SDK modifie son état sur place et le vide au départ.
  room.onStateChange((state) => events.onGame(state.toJSON() as GameView));
  room.onMessage(PRIVATE_VIEW, (view: PrivateView) => events.onPrivateView(view));
  room.onLeave((code) => events.onClose(toCloseReason(code)));

  return {
    code: room.roomId,
    // Sans attendre : la réponse peut n'arriver qu'à la fermeture de la connexion.
    leave: () => void room.leave(),
  };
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
