import {
  type Card,
  CARDS,
  type GameView,
  type PlayerSlot,
  type PrivateView,
} from '@slayers-remains/shared';
import { themeByNumber } from '../theme/themes';
import { atBaseValue, CardBack, CardFace, EmptySlot } from './CardView';
import { opponentOf } from './slots';

/** Les deux lignes de cartes. Tout vient des dernières vues reçues : aucune carte n'est retenue. */
export function Board({ game, mine }: { game: GameView; mine: PrivateView }) {
  return (
    <div className="board">
      <Side game={game} slot={opponentOf(mine.slot)} lockedCard={mine.opponentCard} />
      <Side game={game} slot={mine.slot} lockedCard={mine.playedCard} isMine />
    </div>
  );
}

interface SideProps {
  game: GameView;
  slot: PlayerSlot;
  /** Carte de la manche en cours, si le serveur la montre avant la révélation. */
  lockedCard: Card | null;
  isMine?: boolean;
}

function Side({ game, slot, lockedCard, isMine = false }: SideProps) {
  const player = game.players[slot];
  const theme = themeByNumber(player.theme);
  const label = isMine ? 'Toi' : 'Ton adversaire';
  const currentIndex = game.phase === 'FINISHED' ? null : game.rounds.length;

  function slotContent(index: number) {
    const round = index + 1;
    const settled = game.rounds[index]?.[slot];
    if (settled === 'HIDDEN') return <CardBack round={round} />;
    if (settled) return <CardFace round={round} shown={atBaseValue(settled)} theme={theme} />;
    if (index !== currentIndex) return <EmptySlot round={round} />;
    if (game.revealedRound) {
      return <CardFace round={round} shown={game.revealedRound[slot]} theme={theme} />;
    }
    if (!player.hasPlayed) return <EmptySlot round={round} />;
    return lockedCard === null ? (
      <CardBack round={round} />
    ) : (
      <CardFace round={round} shown={atBaseValue(lockedCard)} theme={theme} />
    );
  }

  return (
    <section className={isMine ? 'side mine' : 'side'} data-theme={theme.id} aria-label={label}>
      <p className="player">
        <span>
          <strong>{label}</strong> : {player.nickname}
        </span>
        <span className="score">Score : {player.score}</span>
      </p>
      <ol className="slots">
        {CARDS.map((_, index) => (
          <li key={index} className={index === currentIndex ? 'current' : undefined}>
            {slotContent(index)}
          </li>
        ))}
      </ol>
    </section>
  );
}
