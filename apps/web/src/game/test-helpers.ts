import type {
  GameView,
  JoinGameOptions,
  PlayerSlot,
  PlayerView,
  PrivateView,
  RevealingGameView,
} from '@slayers-remains/shared';
import { inspect } from 'node:util';
import { vi } from 'vitest';
import {
  type CloseReason,
  ConnectError,
  type ConnectFailure,
  type GameConnector,
  type RoomEvents,
  type RoomLink,
} from './game-connector';

const PLAYER: PlayerView = {
  nickname: '',
  theme: 0,
  score: 0,
  isConnected: true,
  absenceSecondsLeft: 75,
  hasPlayed: false,
  mustPlay: false,
};
const COMMON = {
  secondsLeft: 0,
  players: {
    PLAYER_1: { ...PLAYER, nickname: 'Léo' },
    PLAYER_2: { ...PLAYER, nickname: 'Maëlle' },
  },
  rounds: [],
};

/** La même vue, avec d'autres valeurs pour PLAYER_1 et PLAYER_2. */
export function withPlayers<View extends Pick<GameView, 'players'>>(
  view: View,
  player1: Partial<PlayerView>,
  player2: Partial<PlayerView>,
): View {
  const { PLAYER_1, PLAYER_2 } = view.players;
  return {
    ...view,
    players: { PLAYER_1: { ...PLAYER_1, ...player1 }, PLAYER_2: { ...PLAYER_2, ...player2 } },
  };
}

export const WAITING: GameView = { ...COMMON, phase: 'WAITING' };
export const PLAYING: GameView = {
  ...withPlayers(COMMON, { mustPlay: true }, { mustPlay: true }),
  phase: 'PLAYING',
  secondsLeft: 32,
};
export const REVEALING: RevealingGameView = {
  ...withPlayers(COMMON, { hasPlayed: true }, { hasPlayed: true }),
  phase: 'REVEALING',
  secondsLeft: 4,
  rounds: [{ PLAYER_1: 'BOOST', PLAYER_2: 'HIDDEN' }],
  revealedRound: {
    PLAYER_1: { card: 'BEATER', finalValue: 9, isPowerCancelled: false },
    PLAYER_2: { card: 'REVEAL', finalValue: 2, isPowerCancelled: false },
    winner: 'PLAYER_1',
    reason: 'HIGHEST_VALUE',
    points: 1,
  },
};
export const FINISHED: GameView = {
  ...COMMON,
  phase: 'FINISHED',
  result: { winner: 'PLAYER_1', reason: 'SCORE' },
};

export function privateView(slot: PlayerSlot = 'PLAYER_1'): PrivateView {
  return {
    slot,
    hand: ['REMOVAL', 'REVEAL', 'REVERSE', 'DOUBLE', 'CANCEL', 'BOOST', 'BEATER'],
    playedCard: null,
    opponentCard: null,
    hasBoost: false,
    isCardRandom: false,
  };
}

/** Une demande de connexion reçue par le faux connecteur, à laquelle le test répond. */
export class FakeAttempt {
  readonly leave = vi.fn();
  readonly play = vi.fn<RoomLink['play']>();
  readonly seatKey: string;
  readonly nickname: string;
  readonly theme: number;
  readonly promise: Promise<RoomLink>;
  private resolve!: (link: RoomLink) => void;
  private reject!: (error: ConnectError) => void;
  private isReserved = false;

  constructor(
    /** null pour une création. */
    readonly code: string | null,
    options: JoinGameOptions,
    readonly events: RoomEvents,
    readonly signal: AbortSignal,
  ) {
    this.seatKey = options.seatKey;
    this.nickname = options.nickname;
    this.theme = options.theme;
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    // Comme le vrai connecteur : annuler la requête la fait échouer.
    signal.addEventListener('abort', () => {
      if (!this.isReserved) this.reject(new ConnectError('UNREACHABLE'));
    });
  }

  /** Le serveur a répondu à la requête : l'annuler ne sert plus, la connexion va aboutir. */
  reserve(): void {
    this.isReserved = true;
  }

  async open(code = this.code ?? 'K7M2QX'): Promise<void> {
    this.resolve({ code, play: this.play, leave: this.leave });
    await flush();
  }

  async fail(failure: ConnectFailure): Promise<void> {
    this.reject(new ConnectError(failure));
    await flush();
  }

  close(reason: CloseReason): void {
    this.events.onClose(reason);
  }

  /** Connexion réussie, puis les deux vues. */
  async enter(game: GameView = WAITING, slot: PlayerSlot = 'PLAYER_1'): Promise<void> {
    await this.open();
    this.events.onGame(game);
    this.events.onPrivateView(privateView(slot));
  }
}

export class FakeConnector implements GameConnector {
  readonly attempts: FakeAttempt[] = [];

  create(options: JoinGameOptions, events: RoomEvents, signal: AbortSignal): Promise<RoomLink> {
    return this.add(new FakeAttempt(null, options, events, signal));
  }

  join(
    code: string,
    options: JoinGameOptions,
    events: RoomEvents,
    signal: AbortSignal,
  ): Promise<RoomLink> {
    return this.add(new FakeAttempt(code, options, events, signal));
  }

  get last(): FakeAttempt {
    const attempt = this.attempts.at(-1);
    if (!attempt) throw new Error('Aucune connexion demandée');
    return attempt;
  }

  private add(attempt: FakeAttempt): Promise<RoomLink> {
    this.attempts.push(attempt);
    return attempt.promise;
  }
}

/** Rend la console muette. La fonction rendue donne tout ce qui y a été écrit. */
export function watchConsole(): () => string {
  const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  return () =>
    inspect(
      spies.map((spy) => spy.mock.calls),
      { depth: Infinity, maxStringLength: Infinity, maxArrayLength: Infinity },
    );
}

/** Laisse passer les réponses des promesses, sans attendre de vrai délai. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}
