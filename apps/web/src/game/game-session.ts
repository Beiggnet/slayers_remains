import type { Card, GameView, PrivateView } from '@slayers-remains/shared';
import {
  type CloseReason,
  ConnectError,
  type ConnectFailure,
  type GameConnector,
  type RoomEvents,
  type RoomLink,
} from './game-connector';
import type { SavedSeat, SeatStorage } from './seat-storage';

export type Notice =
  | 'NOT_FOUND'
  | 'FULL'
  | 'UNREACHABLE'
  | 'UNSUPPORTED'
  | 'EXPIRED'
  | 'SEAT_LOST'
  | 'ROOM_CLOSED'
  | 'REPLACED';

export type Intent = 'CREATE' | 'JOIN' | 'RESUME';

/** Ce que les écrans affichent. La clé secrète n'y figure jamais. */
export type SessionState =
  | { status: 'HOME'; notice: Notice | null; canResume: boolean }
  | {
      status: 'CONNECTING';
      intent: Intent;
      isRetrying: boolean;
      /** Univers de la place demandée. */
      theme: number;
    }
  | {
      status: 'IN_ROOM';
      code: string;
      game: GameView;
      mine: PrivateView;
      isOnline: boolean;
      isSaved: boolean;
    };

/** Des propriétés, et non des méthodes : React reçoit ces fonctions seules, sans leur objet. */
export interface GameSession {
  subscribe: (listener: () => void) => () => void;
  /** Rend le même objet tant que rien ne change. */
  getState: () => SessionState;
  /** Reprend la partie de cet onglet après un rafraîchissement. Appelé une fois par main.tsx. */
  resumeTab: () => void;
  /** `nickname` et `code` doivent déjà être vérifiés. `theme` est le numéro de l'univers. */
  create: (nickname: string, theme: number) => void;
  join: (code: string, nickname: string, theme: number) => void;
  resume: () => void;
  /** Demande à poser cette carte pour la manche affichée. Sans effet hors ligne. */
  play: (card: Card) => void;
  leave: () => void;
}

const RETRY_MS = 2000;

/** Place demandée. Le code d'une création reste inconnu jusqu'à la réponse du serveur. */
type NewSeat = Omit<SavedSeat, 'code'> & { code: string | null };

/** Vit hors de React, pour que l'affichage ne puisse ni couper ni doubler une connexion. */
export function createGameSession(connector: GameConnector, storage: SeatStorage): GameSession {
  const listeners = new Set<() => void>();
  let state: SessionState = home(null);

  let intent: Intent = 'CREATE';
  let seatKey = '';
  let nickname = '';
  let theme = 0;
  /** Inconnu pendant une création, jusqu'à la réponse du serveur. */
  let code: string | null = null;
  let isSaved = false;

  /** Numéro de l'essai en cours. Tout événement d'un autre essai est ignoré. */
  let attempt = 0;
  let link: RoomLink | null = null;
  let request: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function setState(next: SessionState): void {
    state = next;
    listeners.forEach((listener) => listener());
  }

  function home(notice: Notice | null): SessionState {
    return { status: 'HOME', notice, canResume: storage.readBrowser() !== null };
  }

  /** Abandonne l'essai en cours et ce qu'il attendait. */
  function stop(): void {
    attempt++;
    clearTimeout(retryTimer);
    request?.abort();
    request = null;
    link = null;
  }

  function goHome(notice: Notice | null): void {
    stop();
    storage.clearTab();
    // Un autre onglet a repris la place : le navigateur doit garder la clé.
    if (notice !== 'REPLACED') storage.clearBrowser(seatKey);
    setState(home(notice));
  }

  function start(nextIntent: Intent, seat: NewSeat): void {
    intent = nextIntent;
    seatKey = seat.seatKey;
    nickname = seat.nickname;
    theme = seat.theme;
    code = seat.code;
    // Avant la connexion : un rafraîchissement pendant l'attente ne doit pas perdre la place.
    isSaved = code === null || storage.saveTab({ code, seatKey, nickname, theme });
    setState({ status: 'CONNECTING', intent, isRetrying: false, theme });
    connect();
  }

  function connect(): void {
    const id = ++attempt;
    const isCurrent = () => id === attempt;
    let game: GameView | null = null;
    let mine: PrivateView | null = null;

    /** N'affiche la partie qu'une fois les deux vues reçues par cette connexion. */
    function show(): void {
      if (code === null || game === null || mine === null) return;
      if (game.phase === 'FINISHED') storage.clearBrowser(seatKey);
      intent = 'RESUME';
      setState({ status: 'IN_ROOM', code, game, mine, isOnline: true, isSaved });
    }

    const events: RoomEvents = {
      onGame(view) {
        if (!isCurrent()) return;
        game = view;
        show();
      },
      onPrivateView(view) {
        if (!isCurrent()) return;
        mine = view;
        show();
      },
      onClose(reason) {
        if (isCurrent()) handleClose(reason);
      },
    };

    request = new AbortController();
    const options = { seatKey, nickname, theme };
    const connecting =
      code === null
        ? connector.create(options, events, request.signal)
        : connector.join(code, options, events, request.signal);

    connecting.then(
      (openedLink) => {
        if (!isCurrent()) {
          // Le joueur est parti pendant la connexion : ne pas garder une place fantôme.
          openedLink.leave();
          return;
        }
        link = openedLink;
        code = openedLink.code;
        saveOpened({ code, seatKey, nickname, theme });
        show();
      },
      (error: unknown) => {
        if (isCurrent()) handleFailure(error);
      },
    );
  }

  /** Une reprise n'écrit rien de plus : le navigateur garde peut-être la partie d'un autre onglet. */
  function saveOpened(seat: SavedSeat): void {
    if (intent === 'RESUME') return;
    const inTab = storage.saveTab(seat);
    const inBrowser = storage.saveBrowser(seat);
    isSaved = inTab && inBrowser;
  }

  function handleFailure(error: unknown): void {
    const failure: ConnectFailure = error instanceof ConnectError ? error.failure : 'UNREACHABLE';
    if (intent === 'CREATE') {
      // Pas de nouvel essai : chacun pourrait ouvrir un salon de plus.
      goHome('UNREACHABLE');
    } else if (failure === 'UNREACHABLE') {
      retryLater();
    } else if (intent === 'JOIN') {
      goHome(failure === 'NOT_FOUND' ? 'NOT_FOUND' : 'FULL');
    } else {
      goHome(failure === 'NOT_FOUND' ? 'EXPIRED' : 'SEAT_LOST');
    }
  }

  function handleClose(reason: CloseReason): void {
    if (reason === 'LOST') {
      handleLoss();
    } else {
      goHome(reason === 'LEFT' ? 'EXPIRED' : reason);
    }
  }

  function handleLoss(): void {
    link = null;
    if (state.status === 'IN_ROOM' && state.game.phase === 'FINISHED') {
      // Le résultat ne change plus. Revenir pourrait échouer et le faire disparaître.
      attempt++;
      return;
    }
    if (state.status === 'IN_ROOM' && state.isOnline) {
      setState({ ...state, isOnline: false });
      connect();
      return;
    }
    // Le salon créé existe : il faut y revenir, pas en ouvrir un second.
    if (intent === 'CREATE') intent = 'RESUME';
    retryLater();
  }

  function retryLater(): void {
    // L'essai raté est terminé : ses derniers événements ne doivent plus compter.
    attempt++;
    if (state.status === 'CONNECTING' && !(state.isRetrying && state.intent === intent)) {
      setState({ status: 'CONNECTING', intent, isRetrying: true, theme });
    }
    retryTimer = setTimeout(connect, RETRY_MS);
  }

  /** Une nouvelle clé par partie, même si ce code est déjà enregistré par un autre onglet. */
  function startWithNewKey(nextIntent: Intent, seat: Omit<NewSeat, 'seatKey'>): void {
    if (state.status !== 'HOME') return;
    let newKey: string;
    try {
      newKey = createSeatKey();
    } catch {
      setState(home('UNSUPPORTED'));
      return;
    }
    start(nextIntent, { ...seat, seatKey: newKey });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    resumeTab() {
      const seat = storage.readTab();
      if (state.status === 'HOME' && seat !== null) start('RESUME', seat);
    },
    create: (nickname, theme) => startWithNewKey('CREATE', { code: null, nickname, theme }),
    join: (code, nickname, theme) => startWithNewKey('JOIN', { code, nickname, theme }),
    resume() {
      if (state.status !== 'HOME') return;
      const seat = storage.readBrowser();
      if (seat === null) {
        // La partie s'est terminée dans un autre onglet depuis l'affichage du bouton.
        setState(home('EXPIRED'));
        return;
      }
      start('RESUME', seat);
    },
    play(card) {
      if (state.status !== 'IN_ROOM' || !state.isOnline) return;
      link?.play({ round: state.game.rounds.length, card });
    },
    leave() {
      if (state.status === 'HOME') return;
      const leftLink = link;
      goHome(null);
      leftLink?.leave();
    },
  };
}

/** 16 octets au hasard, en hexadécimal. */
function createSeatKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
