import {
  type GameOutcome,
  type GameState,
  initGame,
  playRound,
  type RoundResult,
} from '@slayers-remains/rules';
import type {
  Card,
  GameResult,
  GameView,
  PlayerSlot,
  PlayerView,
  PrivateView,
  RevealedCard,
  SettledRound,
} from '@slayers-remains/shared';

/** Phase en cours, avec la donnée qui n'est publiée que pendant celle-ci. */
type Stage =
  | { phase: 'WAITING' | 'PLAYING' }
  | { phase: 'REVEALING'; round: RoundResult }
  | { phase: 'FINISHED'; result: GameResult };

/**
 * Déroulé d'une partie, sans réseau ni horloge. Seul fichier du serveur qui appelle le moteur.
 *
 * `publicView()` et `privateView()` sont les seules sources de ce qui part vers les clients : chaque
 * champ y est nommé, car l'état du moteur contient les deux mains et toutes les cartes jouées.
 *
 * Provisoire jusqu'à l'étape 3 : pas de minuteur ni d'absence, et les deux joueurs posent librement
 * après un REVEAL, sans que la carte adverse soit montrée.
 */
export class Match {
  private game: GameState = initGame();
  private stage: Stage = { phase: 'WAITING' };
  /** Cartes de la manche en cours, gardées jusqu'à la fin de la révélation. */
  private playedCards: Record<PlayerSlot, Card | null> = { PLAYER_1: null, PLAYER_2: null };

  start(): void {
    if (this.stage.phase === 'WAITING') {
      this.stage = { phase: 'PLAYING' };
    }
  }

  /** Pose et verrouille une carte. Un refus ne change rien et ne dit pas pourquoi. */
  playCard(slot: PlayerSlot, round: number, card: Card): boolean {
    if (
      this.stage.phase !== 'PLAYING' ||
      round !== this.game.rounds.length ||
      this.playedCards[slot] !== null ||
      !this.game.players[slot].hand.includes(card)
    ) {
      return false;
    }

    this.playedCards[slot] = card;
    this.revealIfBothPlayed();
    return true;
  }

  /** Termine la révélation : cache les cartes, puis passe à la manche suivante ou à la fin. */
  endReveal(): void {
    if (this.stage.phase !== 'REVEALING') {
      return;
    }
    const { outcome } = this.game;
    this.playedCards = { PLAYER_1: null, PLAYER_2: null };
    this.stage =
      outcome === null
        ? { phase: 'PLAYING' }
        : { phase: 'FINISHED', result: toGameResult(outcome) };
  }

  /** Ce que les deux joueurs ont le droit de voir. */
  publicView(): GameView {
    const { rounds } = this.game;
    // Le moteur a déjà ajouté la manche en cours de révélation : elle n'est pas encore terminée.
    const settledRounds = this.stage.phase === 'REVEALING' ? rounds.slice(0, -1) : rounds;
    const common = {
      secondsLeft: 0, // Provisoire (étape 3).
      players: { PLAYER_1: this.playerView('PLAYER_1'), PLAYER_2: this.playerView('PLAYER_2') },
      rounds: settledRounds.map(toSettledRound),
    };

    switch (this.stage.phase) {
      case 'REVEALING': {
        const { played } = this.stage.round;
        const revealedRound = {
          PLAYER_1: toRevealedCard(played.PLAYER_1),
          PLAYER_2: toRevealedCard(played.PLAYER_2),
        };
        return { ...common, phase: 'REVEALING', revealedRound };
      }
      case 'FINISHED': {
        // Copie : l'appelant ne doit pas pouvoir modifier le résultat gardé ici.
        return { ...common, phase: 'FINISHED', result: { ...this.stage.result } };
      }
      default:
        return { ...common, phase: this.stage.phase };
    }
  }

  /** Ce que seul ce joueur a le droit de voir. */
  privateView(slot: PlayerSlot): PrivateView {
    const { hand, hasBoost } = this.game.players[slot];
    const playedCard = this.playedCards[slot];
    return {
      slot,
      // Le moteur ne retire la carte qu'à la révélation. Elle quitte la main dès la pose, pour ne pas
      // apparaître à la fois ici et dans `playedCard`.
      hand: hand.filter((card) => card !== playedCard),
      playedCard: this.stage.phase === 'REVEALING' ? null : playedCard,
      opponentCard: null, // Provisoire (étape 3).
      // Le moteur prépare le bonus dès la révélation : il n'est montré que pendant le choix.
      hasBoost: this.mustPlay(slot) && hasBoost,
    };
  }

  private revealIfBothPlayed(): void {
    const { PLAYER_1, PLAYER_2 } = this.playedCards;
    if (PLAYER_1 === null || PLAYER_2 === null) {
      return;
    }
    const { game, round } = playRound(this.game, PLAYER_1, PLAYER_2);
    this.game = game;
    this.stage = { phase: 'REVEALING', round };
  }

  private playerView(slot: PlayerSlot): PlayerView {
    return {
      score: this.game.players[slot].score,
      isConnected: true, // Provisoire (étape 3).
      absenceSecondsLeft: 75, // Provisoire (étape 3).
      hasPlayed: this.playedCards[slot] !== null,
      mustPlay: this.mustPlay(slot),
    };
  }

  private mustPlay(slot: PlayerSlot): boolean {
    return this.stage.phase === 'PLAYING' && this.playedCards[slot] === null;
  }
}

function toRevealedCard({ card, finalValue }: RevealedCard): RevealedCard {
  return { card, finalValue };
}

function toSettledRound({ winner, played }: RoundResult): SettledRound {
  switch (winner) {
    case 'PLAYER_1':
      return { PLAYER_1: played.PLAYER_1.card, PLAYER_2: 'HIDDEN' };
    case 'PLAYER_2':
      return { PLAYER_1: 'HIDDEN', PLAYER_2: played.PLAYER_2.card };
    case null:
      return { PLAYER_1: 'HIDDEN', PLAYER_2: 'HIDDEN' };
  }
}

function toGameResult({ winner, reason }: GameOutcome): GameResult {
  // Un match nul n'arrive que lorsque toutes les cartes sont jouées.
  return winner === null ? { winner: 'DRAW', reason: 'NO_CARDS_LEFT' } : { winner, reason };
}
