import { type SchemaType, schema, t } from '@colyseus/schema';
import type {
  Card,
  GamePhase,
  GameResult,
  GameView,
  PlayerSlot,
  PlayerView,
  RevealedCard,
  RevealedRound,
} from '@slayers-remains/shared';

// État envoyé aux deux joueurs, de même forme que GameView. Aucun champ ne doit porter une
// information cachée : tout ce qui est écrit ici part vers les deux clients.

const PlayerState = schema(
  {
    nickname: t.string().default(''),
    theme: t.number().default(0),
    score: t.number().default(0),
    isConnected: t.boolean().default(false),
    absenceSecondsLeft: t.number().default(0),
    hasPlayed: t.boolean().default(false),
    mustPlay: t.boolean().default(false),
  },
  'PlayerState',
);
type PlayerState = SchemaType<typeof PlayerState>;

const PlayersState = schema({ PLAYER_1: PlayerState, PLAYER_2: PlayerState }, 'PlayersState');

const RevealedCardState = schema(
  { card: t.string<Card>(), finalValue: t.number(), isPowerCancelled: t.boolean() },
  'RevealedCardState',
);
type RevealedCardState = SchemaType<typeof RevealedCardState>;

const RevealedRoundState = schema(
  {
    PLAYER_1: RevealedCardState,
    PLAYER_2: RevealedCardState,
    winner: t.string<RevealedRound['winner']>(),
    reason: t.string<RevealedRound['reason']>(),
    points: t.number(),
  },
  'RevealedRoundState',
);

const SettledRoundState = schema(
  { PLAYER_1: t.string<Card | 'HIDDEN'>(), PLAYER_2: t.string<Card | 'HIDDEN'>() },
  'SettledRoundState',
);

const ResultState = schema(
  { winner: t.string<GameResult['winner']>(), reason: t.string<GameResult['reason']>() },
  'ResultState',
);

export const GameState = schema(
  {
    phase: t.string<GamePhase>().default('WAITING'),
    secondsLeft: t.number().default(0),
    players: PlayersState,
    rounds: t.array(SettledRoundState),
    revealedRound: t.ref(RevealedRoundState).optional(),
    result: t.ref(ResultState).optional(),
  },
  'GameState',
);
export type GameState = SchemaType<typeof GameState>;

const SLOTS: readonly PlayerSlot[] = ['PLAYER_1', 'PLAYER_2'];

/** Copie la vue publique champ par champ. Réécrire une valeur identique n'envoie rien. */
export function copyGameView(view: GameView, state: GameState): void {
  state.phase = view.phase;
  state.secondsLeft = view.secondsLeft;
  SLOTS.forEach((slot) => copyPlayer(view.players[slot], state.players[slot]));

  // Une manche terminée ne change plus : seules les nouvelles sont ajoutées.
  for (const { PLAYER_1, PLAYER_2 } of view.rounds.slice(state.rounds.length)) {
    state.rounds.push(new SettledRoundState({ PLAYER_1, PLAYER_2 }));
  }

  if (view.revealedRound === undefined) {
    // Retire de l'état les deux cartes et le résultat, qui n'y restent que pendant la révélation.
    state.revealedRound = undefined;
  } else {
    const { revealedRound } = view;
    const target = (state.revealedRound ??= new RevealedRoundState());
    SLOTS.forEach((slot) => copyRevealedCard(revealedRound[slot], target[slot]));
    target.winner = revealedRound.winner;
    target.reason = revealedRound.reason;
    target.points = revealedRound.points;
  }

  if (view.result !== undefined && state.result === undefined) {
    const { winner, reason } = view.result;
    state.result = new ResultState({ winner, reason });
  }
}

function copyPlayer(view: PlayerView, state: PlayerState): void {
  state.nickname = view.nickname;
  state.theme = view.theme;
  state.score = view.score;
  state.isConnected = view.isConnected;
  state.absenceSecondsLeft = view.absenceSecondsLeft;
  state.hasPlayed = view.hasPlayed;
  state.mustPlay = view.mustPlay;
}

function copyRevealedCard(view: RevealedCard, state: RevealedCardState): void {
  state.card = view.card;
  state.finalValue = view.finalValue;
  state.isPowerCancelled = view.isPowerCancelled;
}
