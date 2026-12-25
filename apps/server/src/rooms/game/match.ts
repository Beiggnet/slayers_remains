import {
  type GameOutcome,
  type GameState,
  initGame,
  type PlayedCard,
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
  RevealedRound,
  SettledRound,
} from '@slayers-remains/shared';

const SLOTS: readonly PlayerSlot[] = ['PLAYER_1', 'PLAYER_2'];

const PLAY_MS = 45_000;
const REVEAL_MS = 4_000;
/** Absence permise à chaque joueur, pour toute la partie. */
const ABSENCE_MS = 75_000;
/** Durée pendant laquelle les deux joueurs peuvent être absents en même temps. */
const BOTH_ABSENT_MS = 30_000;
/** Avant ce délai après le début, un départ volontaire annule la partie. */
const EARLY_LEAVE_MS = 3_000;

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
 * Le temps n'avance que par `advance()`. Un seul décompte sert à la fois : celui des absents s'il y en
 * a, sinon le minuteur de la phase en cours.
 */
export class Match {
  private game: GameState = initGame();
  private stage: Stage = { phase: 'WAITING' };
  /** Cartes de la manche en cours, gardées jusqu'à la fin de la révélation. */
  private playedCards: Record<PlayerSlot, Card | null> = { PLAYER_1: null, PLAYER_2: null };
  /** Joueurs dont la carte de la manche en cours a été tirée au hasard. À ne dire qu'à eux. */
  private isCardRandom: Record<PlayerSlot, boolean> = { PLAYER_1: false, PLAYER_2: false };
  /** Temps restant pour poser une carte ou pour la révélation. */
  private timerMs = 0;
  /** Temps écoulé depuis le début, absences comprises. */
  private elapsedMs = 0;
  private nicknames: Record<PlayerSlot, string> = { PLAYER_1: '', PLAYER_2: '' };
  private themes: Record<PlayerSlot, number> = { PLAYER_1: 0, PLAYER_2: 0 };
  private isConnected: Record<PlayerSlot, boolean> = { PLAYER_1: true, PLAYER_2: true };
  private absenceMs: Record<PlayerSlot, number> = { PLAYER_1: ABSENCE_MS, PLAYER_2: ABSENCE_MS };
  private bothAbsentMs = BOTH_ABSENT_MS;

  /** `randomInt(max)` renvoie un entier au hasard, de 0 à `max - 1`. */
  constructor(private readonly randomInt: (max: number) => number) {}

  start(): void {
    if (this.stage.phase === 'WAITING') {
      this.startRound();
    }
  }

  /** Pose et verrouille une carte. Un refus ne change rien et ne dit pas pourquoi. */
  playCard(slot: PlayerSlot, round: number, card: Card): boolean {
    if (
      !this.mustPlay(slot) ||
      round !== this.game.rounds.length ||
      !this.game.players[slot].hand.includes(card)
    ) {
      return false;
    }

    this.lockCard(slot, card);
    return true;
  }

  /**
   * Fait passer le temps. Il est découpé pour s'arrêter à chaque échéance : un long saut donne ainsi
   * le même résultat que plusieurs petits.
   */
  advance(elapsedMs: number): void {
    let remainingMs = elapsedMs;
    while (remainingMs > 0 && this.isRunning()) {
      const absentSlots = SLOTS.filter((slot) => !this.isConnected[slot]);
      const stepMs = Math.min(remainingMs, this.msUntilDeadline(absentSlots));
      remainingMs -= stepMs;
      this.elapsedMs += stepMs;

      if (absentSlots.length > 0) {
        this.spendAbsence(absentSlots, stepMs);
      } else {
        this.spendTimer(stepMs);
      }
    }
  }

  /** Pseudo déjà vérifié, ou `''` quand la place se libère. */
  setNickname(slot: PlayerSlot, nickname: string): void {
    this.nicknames[slot] = nickname;
  }

  /** Univers déjà vérifié, ou 0 quand la place se libère. */
  setTheme(slot: PlayerSlot, theme: number): void {
    this.themes[slot] = theme;
  }

  setConnected(slot: PlayerSlot, isConnected: boolean): void {
    if (this.stage.phase === 'FINISHED') {
      return;
    }
    this.isConnected[slot] = isConnected;
    if (isConnected) {
      // Un retour met fin à la double absence : la prochaine repartira de 30 secondes.
      this.bothAbsentMs = BOTH_ABSENT_MS;
    }
  }

  /** Départ volontaire : défaite immédiate, ou partie annulée si elle vient de commencer. */
  leave(slot: PlayerSlot): void {
    if (this.isRunning()) {
      this.interrupt(
        this.elapsedMs < EARLY_LEAVE_MS
          ? { winner: 'NONE', reason: 'EARLY_LEAVE' }
          : { winner: opponentOf(slot), reason: 'FORFEIT' },
      );
    }
  }

  /** Ce que les deux joueurs ont le droit de voir. */
  publicView(): GameView {
    const { rounds } = this.game;
    // Le moteur a déjà ajouté la manche en cours de révélation : elle n'est pas encore terminée.
    const settledRounds = this.stage.phase === 'REVEALING' ? rounds.slice(0, -1) : rounds;
    const common = {
      secondsLeft: toSeconds(this.timerMs),
      players: { PLAYER_1: this.playerView('PLAYER_1'), PLAYER_2: this.playerView('PLAYER_2') },
      rounds: settledRounds.map(toSettledRound),
    };

    switch (this.stage.phase) {
      case 'REVEALING': {
        const revealedRound = toRevealedRound(this.stage.round);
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
    return {
      slot,
      // Le moteur ne retire la carte qu'à la révélation. Elle quitte la main dès la pose, même si
      // `playedCard` ne la nomme pas.
      hand: hand.filter((card) => card !== this.playedCards[slot]),
      playedCard: this.cardShownToOpponent(slot),
      // Rien n'indique que cette carte aura le +2 : il ne se voit qu'à la révélation.
      opponentCard: this.cardShownToOpponent(opponentOf(slot)),
      // Le moteur prépare le bonus dès la révélation : il n'est montré que pendant le choix.
      hasBoost: this.mustPlay(slot) && hasBoost,
      isCardRandom: this.isCardRandom[slot],
    };
  }

  /**
   * Carte posée par ce joueur, si REVEAL la montre à son adversaire. Sinon `null` : elle est de dos
   * pour les deux. Seule règle de visibilité d'une carte avant la révélation.
   */
  private cardShownToOpponent(slot: PlayerSlot): Card | null {
    const { seesOpponentCard } = this.game.players[opponentOf(slot)];
    return this.stage.phase === 'PLAYING' && seesOpponentCard ? this.playedCards[slot] : null;
  }

  private isRunning(): boolean {
    return this.stage.phase === 'PLAYING' || this.stage.phase === 'REVEALING';
  }

  private msUntilDeadline(absentSlots: PlayerSlot[]): number {
    if (absentSlots.length === 0) {
      return this.timerMs;
    }
    const absences = absentSlots.map((slot) => this.absenceMs[slot]);
    return absentSlots.length === 2
      ? Math.min(...absences, this.bothAbsentMs)
      : Math.min(...absences);
  }

  private spendTimer(ms: number): void {
    this.timerMs -= ms;
    if (this.timerMs > 0) {
      return;
    }
    if (this.stage.phase === 'REVEALING') {
      this.endReveal();
    } else {
      // Liste établie avant de poser : après un REVEAL, le second joueur garde ses 45 secondes.
      const lateSlots = SLOTS.filter((slot) => this.mustPlay(slot));
      for (const slot of lateSlots) {
        this.lockCard(slot, this.drawCard(slot));
        this.isCardRandom[slot] = true;
      }
    }
  }

  private spendAbsence(absentSlots: PlayerSlot[], ms: number): void {
    absentSlots.forEach((slot) => (this.absenceMs[slot] -= ms));
    if (absentSlots.length === 2) {
      this.bothAbsentMs -= ms;
    }

    const [loser, otherLoser] = absentSlots.filter((slot) => this.absenceMs[slot] <= 0);
    // Deux absences épuisées au même instant annulent aussi la partie : personne n'a perdu avant l'autre.
    const bothRanOut = loser !== undefined && otherLoser !== undefined;

    if (this.bothAbsentMs <= 0 || bothRanOut) {
      this.interrupt({ winner: 'NONE', reason: 'BOTH_ABSENT' });
    } else if (loser !== undefined) {
      this.interrupt({ winner: opponentOf(loser), reason: 'DISCONNECTION' });
    }
  }

  private drawCard(slot: PlayerSlot): Card {
    const { hand } = this.game.players[slot];
    const card = hand[this.randomInt(hand.length)];
    if (card === undefined) {
      throw new Error('Le tirage au hasard est sorti de la main.');
    }
    return card;
  }

  private startRound(): void {
    this.playedCards = { PLAYER_1: null, PLAYER_2: null };
    this.isCardRandom = { PLAYER_1: false, PLAYER_2: false };
    this.stage = { phase: 'PLAYING' };
    this.timerMs = PLAY_MS;
  }

  /** Verrouille une carte déjà vérifiée, posée par le joueur ou tirée au hasard. */
  private lockCard(slot: PlayerSlot, card: Card): void {
    this.playedCards[slot] = card;

    const { PLAYER_1, PLAYER_2 } = this.playedCards;
    if (PLAYER_1 !== null && PLAYER_2 !== null) {
      const { game, round } = playRound(this.game, PLAYER_1, PLAYER_2);
      this.game = game;
      this.stage = { phase: 'REVEALING', round };
      this.timerMs = REVEAL_MS;
    } else if (this.game.players[opponentOf(slot)].seesOpponentCard) {
      // L'adversaire découvre cette carte et choisit à son tour.
      this.timerMs = PLAY_MS;
    }
  }

  private endReveal(): void {
    const { outcome } = this.game;
    if (outcome === null) {
      this.startRound();
    } else {
      this.finish(toGameResult(outcome));
    }
  }

  /** Arrête la partie avant son terme. Un résultat déjà donné par le moteur ne change plus. */
  private interrupt(result: GameResult): void {
    const { outcome } = this.game;
    this.finish(outcome === null ? result : toGameResult(outcome));
  }

  /** Une carte posée mais pas révélée retourne dans la main de son joueur, sans être montrée. */
  private finish(result: GameResult): void {
    this.playedCards = { PLAYER_1: null, PLAYER_2: null };
    this.isCardRandom = { PLAYER_1: false, PLAYER_2: false };
    this.stage = { phase: 'FINISHED', result };
    this.timerMs = 0;
  }

  private playerView(slot: PlayerSlot): PlayerView {
    return {
      nickname: this.nicknames[slot],
      theme: this.themes[slot],
      score: this.game.players[slot].score,
      isConnected: this.isConnected[slot],
      absenceSecondsLeft: toSeconds(this.absenceMs[slot]),
      hasPlayed: this.playedCards[slot] !== null,
      mustPlay: this.mustPlay(slot),
    };
  }

  private mustPlay(slot: PlayerSlot): boolean {
    // Après un REVEAL, celui qui verra la carte adverse attend qu'elle soit posée.
    const waitsForOpponent =
      this.game.players[slot].seesOpponentCard && this.playedCards[opponentOf(slot)] === null;
    return this.stage.phase === 'PLAYING' && this.playedCards[slot] === null && !waitsForOpponent;
  }
}

function opponentOf(slot: PlayerSlot): PlayerSlot {
  return slot === 'PLAYER_1' ? 'PLAYER_2' : 'PLAYER_1';
}

/** Arrondi vers le haut : 0 ne s'affiche que lorsque le temps est écoulé. */
function toSeconds(ms: number): number {
  return Math.ceil(ms / 1000);
}

function toRevealedRound({ played, winner, reason, points }: RoundResult): RevealedRound {
  return {
    PLAYER_1: toRevealedCard(played.PLAYER_1),
    PLAYER_2: toRevealedCard(played.PLAYER_2),
    winner: winner ?? 'DRAW',
    reason,
    points,
  };
}

function toRevealedCard({ card, finalValue, isPowerCancelled }: PlayedCard): RevealedCard {
  return { card, finalValue, isPowerCancelled };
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
