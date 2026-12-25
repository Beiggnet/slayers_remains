import type {
  GameResult,
  GameView,
  PlayerSlot,
  PrivateView,
  RevealedRound,
} from '@slayers-remains/shared';
import { opponentOf } from './slots';

export interface TurnMessage {
  title: string;
  lines: string[];
}

/** Traduit les vues du serveur en phrases. Ne nomme aucune carte et ne déduit aucun résultat. */
export function turnMessage(game: GameView, mine: PrivateView, isOnline: boolean): TurnMessage {
  const me = game.players[mine.slot];
  const opponent = game.players[opponentOf(mine.slot)];

  if (game.phase === 'FINISHED') {
    return endMessage(game.result, mine.slot, `Score : ${me.score} à ${opponent.score}.`);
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

function endMessage({ winner }: GameResult, slot: PlayerSlot, score: string): TurnMessage {
  if (winner === 'NONE') return { title: 'Partie annulée', lines: ['Personne ne perd.', score] };
  if (winner === 'DRAW') return { title: 'Match nul', lines: [score] };
  return { title: winner === slot ? 'Tu as gagné' : 'Tu as perdu', lines: [score] };
}
