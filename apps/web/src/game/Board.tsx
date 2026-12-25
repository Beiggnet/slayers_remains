import {
  type Card,
  CARDS,
  type GameView,
  type PlayerSlot,
  type PrivateView,
} from '@slayers-remains/shared';
import { sceneryImage } from '../theme/images';
import { themeByNumber } from '../theme/themes';
import { atBaseValue, CardBack, CardFace, EmptySlot } from './CardView';
import { opponentOf } from './slots';

/** Un losange par point, jusqu'à 4. Simple décor : le score reste écrit à côté et peut aller à 5. */
const PIPS = [1, 2, 3, 4];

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
    if (settled === 'HIDDEN') return <CardBack round={round} theme={theme} />;
    if (settled) return <CardFace round={round} shown={atBaseValue(settled)} theme={theme} />;
    if (index !== currentIndex) return <EmptySlot round={round} />;
    if (game.revealedRound) {
      return <CardFace round={round} shown={game.revealedRound[slot]} theme={theme} />;
    }
    if (!player.hasPlayed) return <EmptySlot round={round} />;
    return lockedCard === null ? (
      <CardBack round={round} theme={theme} />
    ) : (
      <CardFace round={round} shown={atBaseValue(lockedCard)} theme={theme} />
    );
  }

  return (
    <section className={isMine ? 'side mine' : 'side'} data-theme={theme.id} aria-label={label}>
      <img className="scenery" src={sceneryImage(theme)} alt="" />
      <p className="player">
        <span>
          <strong>{label}</strong> : {player.nickname}
        </span>
        <span className="score">
          <span className="pips" aria-hidden="true">
            {PIPS.map((point) => (
              <span key={point} className={point <= player.score ? 'pip won' : 'pip'} />
            ))}
          </span>
          <span>Score : {player.score}</span>
        </span>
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
