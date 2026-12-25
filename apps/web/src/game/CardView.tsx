import { type Card, CARD_VALUES, type RevealedCard } from '@slayers-remains/shared';
import { cardName } from '../theme/cards';
import { backImage, cardImage } from '../theme/images';
import type { Theme } from '../theme/themes';

/** Une carte montrée hors de la révélation : sa valeur de base, sans rien dire d'un éventuel +2. */
export function atBaseValue(card: Card): RevealedCard {
  return { card, finalValue: CARD_VALUES[card], isPowerCancelled: false };
}

function valueText({ card, finalValue }: RevealedCard): string {
  const base = CARD_VALUES[card];
  return finalValue === base
    ? String(finalValue)
    : `${base} + ${finalValue - base} = ${finalValue}`;
}

/** Pour les lecteurs d'écran. */
export function describeCard(shown: RevealedCard, theme: Theme): string {
  const text = `${cardName(shown.card, theme)}, valeur ${valueText(shown)}`;
  return shown.isPowerCancelled ? `${text}, pouvoir annulé` : text;
}

interface CardFaceProps {
  /** Numéro de la manche, à partir de 1. */
  round: number;
  shown: RevealedCard;
  theme: Theme;
}

export function CardFace({ round, shown, theme }: CardFaceProps) {
  const isBoosted = shown.finalValue !== CARD_VALUES[shown.card];
  return (
    <div className="card">
      <span className="visually-hidden">{`Manche ${round} : ${describeCard(shown, theme)}`}</span>
      <img className="card-art" src={cardImage(shown.card, theme)} alt="" />
      <span className={isBoosted ? 'card-value boosted' : 'card-value'} aria-hidden="true">
        {valueText(shown)}
      </span>
      <span className="card-caption" aria-hidden="true">
        <span className="card-name">{cardName(shown.card, theme)}</span>
        {shown.isPowerCancelled && <span className="card-note">Pouvoir annulé</span>}
      </span>
    </div>
  );
}

/**
 * Ne reçoit ni carte ni valeur : rien dans la page ne doit permettre de deviner la carte.
 * L'univers est celui de son propriétaire, déjà connu des deux joueurs.
 */
export function CardBack({ round, theme }: { round: number; theme: Theme }) {
  return (
    <div className="card card-back">
      <span className="visually-hidden">{`Manche ${round} : carte face cachée`}</span>
      <img className="card-art" src={backImage(theme)} alt="" />
    </div>
  );
}

export function EmptySlot({ round }: { round: number }) {
  return (
    <div className="card card-empty">
      <span className="visually-hidden">{`Manche ${round} : aucune carte`}</span>
      <span aria-hidden="true">{round}</span>
    </div>
  );
}
