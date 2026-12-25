import {
  type Card,
  CARDS,
  type GameView,
  type PlayerSlot,
  type PlayerView,
  type PrivateView,
  type RevealedRound,
} from '@slayers-remains/shared';
import { type FocusEvent, useLayoutEffect, useRef, useState } from 'react';
import { preloadImages } from '../theme/images';
import { type Theme, themeByNumber } from '../theme/themes';
import { Board } from './Board';
import { describeCard } from './CardView';
import { Hand } from './Hand';
import { opponentOf } from './slots';
import { turnMessage } from './turn-message';

/** À partir de là, le minuteur passe en rouge. */
const URGENT_SECONDS = 10;

interface Props {
  game: GameView;
  mine: PrivateView;
  isOnline: boolean;
  onPlay: (card: Card) => void;
}

/** Partie en cours ou terminée. Ne retient que la sélection, l'envoi en cours et les dessins chargés. */
export function GameScreen({ game, mine, isOnline, onPlay }: Props) {
  const me = game.players[mine.slot];
  const opponent = game.players[opponentOf(mine.slot)];
  const theme = themeByNumber(me.theme);
  const opponentTheme = themeByNumber(opponent.theme);

  // Pendant le premier rendu, donc avant que la main ne demande ses propres dessins.
  useState(() => preloadImages([theme, opponentTheme]));
  const [selection, setSelection] = useState<Card | null>(null);
  /** Manche dont la carte est partie. Bloque la pose, sans retenir quelle carte. */
  const [sentRound, setSentRound] = useState<number | null>(null);
  const [hadPlayed, setHadPlayed] = useState(me.hasPlayed);

  // Hors ligne, l'envoi a pu se perdre : le joueur doit pouvoir recommencer.
  if (!isOnline && sentRound !== null) setSentRound(null);
  // Vrai aussi quand le serveur a tiré la carte au hasard.
  if (hadPlayed !== me.hasPlayed) {
    setHadPlayed(me.hasPlayed);
    if (me.hasPlayed) setSelection(null);
  }

  const { message, focusTracker } = useFocusFallback();
  const { title, lines } = turnMessage(game, mine, isOnline);
  const selected = selection !== null && mine.hand.includes(selection) ? selection : null;

  function play(card: Card) {
    setSelection(null);
    setSentRound(game.rounds.length);
    onPlay(card);
  }

  return (
    <div className="game">
      <Timer game={game} opponent={opponent} isOnline={isOnline} />
      <Board game={game} mine={mine} />
      <div className="panel message" role="status" ref={message} tabIndex={-1}>
        <h2>{title}</h2>
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {isOnline && game.revealedRound && (
          <p className="visually-hidden">
            {describeRound(game.revealedRound, mine.slot, theme, opponentTheme)}
          </p>
        )}
      </div>
      {game.phase !== 'FINISHED' && (
        <div className="hand-area" {...focusTracker}>
          <Hand
            hand={mine.hand}
            theme={theme}
            opponentTheme={opponentTheme}
            selected={selected}
            onSelect={setSelection}
            mustPlay={me.mustPlay}
            hasBoost={mine.hasBoost && me.mustPlay}
            isSending={me.mustPlay && sentRound === game.rounds.length}
            isOnline={isOnline}
            onPlay={play}
          />
        </div>
      )}
    </div>
  );
}

interface TimerProps {
  game: GameView;
  opponent: PlayerView;
  isOnline: boolean;
}

/** Temps donné par le serveur, à titre indicatif. Les secondes ne sont pas lues à voix haute. */
function Timer({ game, opponent, isOnline }: TimerProps) {
  if (game.phase === 'FINISHED') return null;
  const round = `Manche ${game.rounds.length + 1} sur ${CARDS.length}`;
  const isRunning = isOnline && opponent.isConnected;
  const isUrgent = isRunning && game.phase === 'PLAYING' && game.secondsLeft <= URGENT_SECONDS;

  function text(): string {
    // Hors ligne, la dernière vue est figée : aucun décompte ne serait juste.
    if (!isOnline) return round;
    if (!opponent.isConnected) {
      return `${round}, en pause. Ton adversaire a ${opponent.absenceSecondsLeft} s pour revenir.`;
    }
    return game.phase === 'REVEALING'
      ? `${round}. Suite dans ${game.secondsLeft} s`
      : `${round}, ${game.secondsLeft} s`;
  }

  return (
    <>
      <p className={isUrgent ? 'timer urgent' : 'timer'}>{text()}</p>
      <p role="status" className="visually-hidden">
        {isUrgent && 'Le temps est presque écoulé.'}
      </p>
    </>
  );
}

function describeRound(
  round: RevealedRound,
  slot: PlayerSlot,
  theme: Theme,
  opponentTheme: Theme,
): string {
  const myCard = describeCard(round[slot], theme);
  const opponentCard = describeCard(round[opponentOf(slot)], opponentTheme);
  return `Ta carte : ${myCard}. Carte adverse : ${opponentCard}.`;
}

/**
 * Quand le bouton ou la carte qui a le focus disparaît, le focus va sur le message. Sinon, le clavier
 * repartirait du haut de la page.
 */
function useFocusFallback() {
  const message = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | null>(null);

  useLayoutEffect(() => {
    if (focused.current === null || focused.current.isConnected) return;
    focused.current = null;
    if (document.activeElement === document.body) message.current?.focus();
  });

  return {
    message,
    focusTracker: {
      onFocus: (event: FocusEvent) => {
        focused.current = event.target;
      },
      // React n'appelle pas onBlur pour un élément qu'il retire lui-même.
      onBlur: () => {
        focused.current = null;
      },
    },
  };
}
