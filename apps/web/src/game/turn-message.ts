import type {
  FinishedGameView,
  GameResult,
  GameView,
  PlayerSlot,
  PrivateView,
  RevealedRound,
} from '@slayers-remains/shared';
import { cardName } from '../theme/cards';
import { themeByNumber } from '../theme/themes';
import { opponentOf } from './slots';

export interface TurnMessage {
  title: string;
  lines: string[];
}

/**
 * Traduit les vues du serveur en phrases, sans déduire aucun résultat. La seule carte nommée est
 * REMOVAL quand elle a gagné la partie : elle reste visible sur le plateau.
 */
export function turnMessage(game: GameView, mine: PrivateView, isOnline: boolean): TurnMessage {
  const me = game.players[mine.slot];
  const opponent = game.players[opponentOf(mine.slot)];

  if (game.phase === 'FINISHED') {
    const { title, lines } = endMessage(game, mine.slot);
    return { title, lines: [...lines, `Score : ${me.score} à ${opponent.score}.`] };
  }
  const isRevealing = game.phase === 'REVEALING';
  if (!isOnline) return offlineMessage(me.absenceSecondsLeft, isRevealing);

  const { title, lines } = isRevealing
    ? roundMessage(game.revealedRound, mine.slot)
    : choiceMessage(game, mine);
  // La vue commune arrive avant la vue privée : à la manche suivante, `isCardRandom` est encore vrai
  // un court instant.
  if (mine.isCardRandom && me.hasPlayed) {
    lines.unshift('Temps écoulé : ta carte a été tirée au hasard.');
  }
  if (!opponent.isConnected) {
    const absence = 'Ton adversaire est déconnecté. Le jeu est en pause.';
    // Pendant la révélation, la partie est peut-être déjà décidée : ne rien promettre.
    lines.push(isRevealing ? absence : `${absence} S'il ne revient pas à temps, tu gagnes.`);
  }
  return { title, lines };
}

/** La dernière vue reçue est figée : elle ne donne que le temps d'absence d'avant la coupure. */
function offlineMessage(absenceSecondsLeft: number, isRevealing: boolean): TurnMessage {
  const absence = `Avant la coupure, il te restait ${absenceSecondsLeft} s d'absence pour toute la partie.`;
  return {
    title: 'Connexion perdue',
    lines: [
      "Nouvel essai en cours. Le plateau date d'avant la coupure.",
      // Pendant la révélation, la partie est peut-être déjà décidée.
      isRevealing ? absence : `${absence} Si tu les épuises, tu perds.`,
    ],
  };
}

function choiceMessage(game: GameView, mine: PrivateView): TurnMessage {
  const me = game.players[mine.slot];
  const opponent = game.players[opponentOf(mine.slot)];

  if (me.hasPlayed) {
    return {
      title: 'Carte posée',
      lines: [
        mine.playedCard === null
          ? 'Ton adversaire choisit la sienne.'
          : 'Ton adversaire voit ta carte et choisit la sienne.',
      ],
    };
  }
  if (!me.mustPlay) {
    return {
      title: 'Ton adversaire pose en premier',
      lines: ['Tu verras sa carte, puis tu choisiras la tienne.'],
    };
  }
  if (opponent.hasPlayed) {
    return mine.opponentCard === null
      ? { title: 'À toi de jouer', lines: ['Ton adversaire a posé sa carte.'] }
      : {
          title: 'Tu vois la carte adverse',
          lines: ['Elle est verrouillée. Choisis ta réponse.'],
        };
  }
  return opponent.mustPlay
    ? { title: 'À toi de jouer', lines: ['Choisis une carte dans ta main.'] }
    : {
        title: 'À toi de poser en premier',
        lines: ['Ton adversaire verra ta carte avant de choisir.'],
      };
}

function roundMessage({ winner, reason, points }: RevealedRound, slot: PlayerSlot): TurnMessage {
  const isMine = winner === slot;
  const lines = [reasonText(reason, isMine)];
  if (points > 0) {
    const gain = `+${points} ${points > 1 ? 'points' : 'point'}`;
    lines.push(isMine ? gain : `${gain} pour ton adversaire`);
  }
  if (winner === 'DRAW') return { title: 'Égalité', lines };
  return { title: isMine ? 'Tu gagnes la manche' : 'Ton adversaire gagne la manche', lines };
}

function reasonText(reason: RevealedRound['reason'], isMine: boolean): string {
  switch (reason) {
    case 'REMOVAL':
      return `La partie est ${isMine ? 'gagnée' : 'perdue'} sur ce coup.`;
    case 'HIGHEST_VALUE':
      return 'La plus haute valeur gagne.';
    case 'LOWEST_VALUE':
      return 'Manche inversée : la plus petite valeur gagne.';
    case 'TIE':
      return 'Valeurs égales : personne ne marque.';
  }
}

function endMessage({ result, players }: FinishedGameView, slot: PlayerSlot): TurnMessage {
  if (result.winner === 'NONE') {
    return {
      title: 'Partie annulée',
      lines: [
        result.reason === 'BOTH_ABSENT'
          ? 'Vous avez été absents en même temps trop longtemps. Personne ne perd.'
          : 'Un joueur est parti dès le début. Personne ne perd.',
      ],
    };
  }
  if (result.winner === 'DRAW') {
    return {
      title: 'Match nul',
      lines: ['Toutes les cartes sont jouées et vos scores sont égaux.'],
    };
  }
  const isMine = result.winner === slot;
  // La carte porte son nom dans l'univers du gagnant, comme sur le plateau.
  const removalName = cardName('REMOVAL', themeByNumber(players[result.winner].theme));
  return {
    title: isMine ? 'Tu as gagné' : 'Tu as perdu',
    lines: [endReasonText(result.reason, isMine, removalName)],
  };
}

type WinReason = Extract<GameResult, { winner: PlayerSlot }>['reason'];

/** Ne nomme jamais la carte perdante : elle est recachée. */
function endReasonText(reason: WinReason, isMine: boolean, removalName: string): string {
  switch (reason) {
    case 'REMOVAL':
      // Espaces insécables : les guillemets restent avec le nom.
      return isMine
        ? `Ta carte «\u00A0${removalName}\u00A0» remporte toute la partie.`
        : `La carte «\u00A0${removalName}\u00A0» de ton adversaire remporte toute la partie.`;
    case 'SCORE':
      return isMine
        ? 'Tu as atteint les 4 points nécessaires.'
        : 'Ton adversaire a atteint les 4 points nécessaires.';
    case 'NO_CARDS_LEFT':
      return isMine
        ? 'Toutes les cartes sont jouées. Tu as le plus haut score.'
        : 'Toutes les cartes sont jouées. Ton adversaire a le plus haut score.';
    case 'DISCONNECTION':
      return isMine
        ? "Ton adversaire a épuisé ses 75 secondes d'absence."
        : "Tu as épuisé tes 75 secondes d'absence.";
    case 'FORFEIT':
      return isMine ? 'Ton adversaire a quitté la partie.' : 'Tu as quitté la partie.';
  }
}
