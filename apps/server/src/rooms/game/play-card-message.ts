import { type Card, CARDS, type PlayCardMessage } from '@slayers-remains/shared';

/**
 * Vérifie la forme d'un message PLAY_CARD, qui vient d'un client peut-être modifié. Renvoie `null`
 * au moindre écart, champ en trop compris. Match vérifie ensuite si la carte peut être jouée.
 */
export function parsePlayCardMessage(message: unknown): PlayCardMessage | null {
  if (typeof message !== 'object' || message === null || Object.keys(message).length !== 2) {
    return null;
  }
  if (!Object.hasOwn(message, 'round') || !Object.hasOwn(message, 'card')) {
    return null;
  }
  const { round, card } = message as Record<keyof PlayCardMessage, unknown>;
  return Number.isInteger(round) && isCard(card) ? { round: round as number, card } : null;
}

// Recherche dans la liste, et non `value in CARD_VALUES`, qui accepterait "constructor".
function isCard(value: unknown): value is Card {
  return (CARDS as readonly unknown[]).includes(value);
}
