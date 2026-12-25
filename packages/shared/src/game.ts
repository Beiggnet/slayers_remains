import type { Card } from './cards.js';

/** Place d'un joueur dans la partie, à ne pas confondre avec l'identifiant de son compte. */
export type PlayerSlot = 'PLAYER_1' | 'PLAYER_2';

/** Ce qui a décidé d'une manche. `LOWEST_VALUE` : la manche était inversée par REVERSE. */
export type RoundReason = 'REMOVAL' | 'HIGHEST_VALUE' | 'LOWEST_VALUE' | 'TIE';

/** Salon Colyseus d'une partie. */
export const GAME_ROOM = 'game';
/** Sans I, L, O, 0 ni 1, qui se confondent à la lecture. */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 6;
/** Message du client vers le serveur : PlayCardMessage. */
export const PLAY_CARD = 'play-card';
/** Message du serveur vers un seul client : PrivateView. */
export const PRIVATE_VIEW = 'private-view';
/**
 * Fermeture d'une connexion remplacée par une plus récente du même joueur. Le client ne doit pas
 * réessayer : il reprendrait la place à son tour.
 */
export const SEAT_REPLACED_CODE = 4100;
/** Fermeture du salon par le serveur, par exemple si le créateur n'est pas revenu à temps. */
export const ROOM_CLOSED_CODE = 4101;

/** Univers possibles, numérotés à partir de 0. Seul le front connaît leurs noms. */
export const THEME_COUNT = 4;

/** Options de create() et joinById(). */
export interface JoinGameOptions {
  /**
   * 32 caractères hexadécimaux tirés par le navigateur, une clé par partie. La même clé rend sa place
   * au joueur qui revient. Secret : ne jamais la renvoyer.
   */
  seatKey: string;
  /**
   * Accepté par checkNickname(), sinon l'entrée est refusée. Exigé aussi au retour, où il est ignoré :
   * la place garde le pseudo de la première entrée.
   */
  nickname: string;
  /**
   * Univers choisi, entier de 0 à THEME_COUNT - 1, sinon l'entrée est refusée. Comme le pseudo, exigé
   * au retour mais ignoré.
   */
  theme: number;
}

export interface PlayCardMessage {
  /** `rounds.length` vu par le client : une carte arrivée trop tard est ainsi ignorée. */
  round: number;
  card: Card;
}

/** Ce que les deux joueurs savent d'un joueur. */
export interface PlayerView {
  /** Vide quand la place est libre. */
  nickname: string;
  /** Univers du joueur, de 0 à THEME_COUNT - 1. Vaut 0 quand la place est libre. */
  theme: number;
  score: number;
  /** Faux aussi quand la place est libre, avant le début. */
  isConnected: boolean;
  absenceSecondsLeft: number;
  /** A posé une carte, sans dire laquelle. */
  hasPlayed: boolean;
  mustPlay: boolean;
  // Champs secrets du moteur : `never` empêche d'y copier un PlayerState entier.
  hand?: never;
  hasBoost?: never;
  seesOpponentCard?: never;
}

export interface RevealedCard {
  card: Card;
  /** Valeur comparée pendant la manche, bonus de BOOST compris. */
  finalValue: number;
  /** Vrai si la carte CANCEL adverse a annulé son pouvoir. */
  isPowerCancelled: boolean;
}

/** Les deux cartes d'une manche et son résultat, visibles pendant la révélation seulement. */
export interface RevealedRound {
  PLAYER_1: RevealedCard;
  PLAYER_2: RevealedCard;
  winner: PlayerSlot | 'DRAW';
  reason: RoundReason;
  /** Points marqués par le gagnant, 0 pour REMOVAL et TIE. */
  points: number;
}

/** Manche terminée : seule la carte gagnante reste visible. À égalité, les deux sont cachées. */
export type SettledRound =
  | { PLAYER_1: Card; PLAYER_2: 'HIDDEN' }
  | { PLAYER_1: 'HIDDEN'; PLAYER_2: Card }
  | { PLAYER_1: 'HIDDEN'; PLAYER_2: 'HIDDEN' };

export type GameResult =
  | {
      winner: PlayerSlot;
      reason: 'REMOVAL' | 'SCORE' | 'NO_CARDS_LEFT' | 'DISCONNECTION' | 'FORFEIT';
    }
  | { winner: 'DRAW'; reason: 'NO_CARDS_LEFT' }
  /** Partie annulée : deux absents en même temps, ou départ moins de 3 secondes après le début. */
  | { winner: 'NONE'; reason: 'BOTH_ABSENT' | 'EARLY_LEAVE' };

interface CommonGameView {
  /** Temps restant pour jouer ou pour la révélation, 0 dans les autres phases. */
  secondsLeft: number;
  players: Record<PlayerSlot, PlayerView>;
  /** Manches terminées, dans l'ordre. La manche en cours de révélation n'y est pas encore. */
  rounds: SettledRound[];
}

/** Aucune carte de la manche en cours n'a sa place ici. */
export interface PendingGameView extends CommonGameView {
  phase: 'WAITING' | 'PLAYING';
  revealedRound?: never;
  result?: never;
}

export interface RevealingGameView extends CommonGameView {
  phase: 'REVEALING';
  revealedRound: RevealedRound;
  result?: never;
}

export interface FinishedGameView extends CommonGameView {
  phase: 'FINISHED';
  revealedRound?: never;
  result: GameResult;
}

/** État envoyé aux deux joueurs : ne jamais y mettre une information cachée. */
export type GameView = PendingGameView | RevealingGameView | FinishedGameView;
export type GamePhase = GameView['phase'];

/** Informations réservées à un joueur : ne jamais les envoyer à son adversaire. */
export interface PrivateView {
  slot: PlayerSlot;
  hand: Card[];
  /**
   * Sa carte posée, seulement si l'adversaire la voit grâce à REVEAL, jusqu'à la révélation. Sinon
   * `null` : `hasPlayed` suffit pour afficher une carte de dos.
   */
  playedCard: Card | null;
  /** Carte adverse verrouillée, montrée grâce à REVEAL, jusqu'à la révélation. */
  opponentCard: Card | null;
  /** Vrai seulement pendant qu'il choisit sa carte et que celle-ci recevra le +2. */
  hasBoost: boolean;
  /** Vrai si le minuteur a posé sa carte de la manche en cours, jusqu'à la fin de la révélation. */
  isCardRandom: boolean;
}
