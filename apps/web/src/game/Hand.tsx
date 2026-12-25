import { type Card, CARD_VALUES } from '@slayers-remains/shared';
import { useId } from 'react';
import { cardName, powerText } from '../theme/cards';
import { cardImage } from '../theme/images';
import type { Theme } from '../theme/themes';

interface Props {
  hand: Card[];
  theme: Theme;
  opponentTheme: Theme;
  selected: Card | null;
  onSelect: (card: Card) => void;
  mustPlay: boolean;
  hasBoost: boolean;
  /** Carte envoyée, réponse du serveur attendue. */
  isSending: boolean;
  isOnline: boolean;
  onPlay: (card: Card) => void;
}

/** La main du joueur. Une carte se lit à tout moment ; seul le bouton de pose dépend du tour. */
export function Hand({
  hand,
  theme,
  opponentTheme,
  selected,
  onSelect,
  mustPlay,
  hasBoost,
  isSending,
  isOnline,
  onPlay,
}: Props) {
  const titleId = useId();
  if (hand.length === 0) return null;
  return (
    <section className="hand" aria-labelledby={titleId}>
      <h2 id={titleId} className="visually-hidden">
        Ta main
      </h2>
      <p role="status" className="boost">
        {hasBoost && (
          <>
            <strong>+2</strong> sur ta prochaine carte
          </>
        )}
      </p>
      <ul className="hand-cards">
        {hand.map((card) => (
          <li key={card}>
            {/* Un second appui garde la carte choisie : un double clic ne doit pas l'annuler. */}
            <button type="button" aria-pressed={card === selected} onClick={() => onSelect(card)}>
              <img className="card-art" src={cardImage(card, theme)} alt="" />
              <span className="card-value">{CARD_VALUES[card]}</span>{' '}
              <span className="card-caption">
                <span className="card-name">{cardName(card, theme)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="choice">
        <p role="status">
          {selected !== null && (
            <>
              <strong>{cardName(selected, theme)}</strong> : {powerText(selected, opponentTheme)}
            </>
          )}
        </p>
        {mustPlay && selected !== null && !isSending && (
          // Hors ligne, il reste en place pour ne pas faire perdre le focus.
          <button
            type="button"
            className={isOnline ? 'primary' : undefined}
            aria-disabled={!isOnline}
            onClick={() => {
              if (isOnline) onPlay(selected);
            }}
          >
            Poser cette carte
          </button>
        )}
        {isSending && <p>Envoi de ta carte…</p>}
        {mustPlay && !isOnline && <p>Tu pourras poser ta carte une fois reconnecté.</p>}
        {mustPlay && isOnline && <p>À zéro, une carte est jouée au hasard.</p>}
      </div>
    </section>
  );
}
