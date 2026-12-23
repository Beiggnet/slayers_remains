import type { Card } from '@slayers-remains/shared';

/** Place d'un joueur dans la partie, à ne pas confondre avec l'identifiant de son compte. */
export type PlayerSlot = 'PLAYER_1' | 'PLAYER_2';

export interface PlayerState {
  /** Cartes que le joueur peut encore jouer. */
  readonly hand: readonly Card[];
  readonly score: number;
  /** BOOST joué à la manche précédente : la prochaine carte vaut 2 de plus. */
  readonly hasBoost: boolean;
  /** REVEAL joué à la manche précédente : l'adversaire pose en premier et montre sa carte. */
  readonly seesOpponentCard: boolean;
}

/**
 * État complet d'une partie, mains des deux joueurs comprises. Réservé au serveur : ne jamais
 * l'envoyer tel quel à un joueur.
 */
export interface GameState {
  readonly players: Readonly<Record<PlayerSlot, PlayerState>>;
  /** Manches déjà jouées, dans l'ordre. */
  readonly rounds: readonly RoundResult[];
  /** `null` tant que la partie continue. */
  readonly outcome: GameOutcome | null;
}

export interface GameOutcome {
  /** `null` en cas de match nul. */
  readonly winner: PlayerSlot | null;
  readonly reason: 'REMOVAL' | 'SCORE' | 'NO_CARDS_LEFT';
}

export interface PlayedCard {
  readonly card: Card;
  /** Valeur comparée pendant la manche, bonus de BOOST compris. */
  readonly finalValue: number;
  /** Vrai si la carte CANCEL adverse a annulé son pouvoir. */
  readonly isPowerCancelled: boolean;
}

export interface RoundResult {
  readonly played: Readonly<Record<PlayerSlot, PlayedCard>>;
  /** `null` en cas d'égalité. */
  readonly winner: PlayerSlot | null;
  /**
   * Points marqués par le gagnant : 2 avec DOUBLE, sinon 1. Vaut 0 à égalité, ou quand REMOVAL bat
   * BEATER, car la partie est alors gagnée sans compter les points.
   */
  readonly points: number;
}
