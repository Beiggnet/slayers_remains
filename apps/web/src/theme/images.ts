import { type Card, CARDS } from '@slayers-remains/shared';
import { type Theme, THEMES } from './themes';

const FILES = import.meta.glob<string>(['../assets/cards/*/*.svg', '../assets/sceneries/*.svg'], {
  eager: true,
  query: '?url',
  import: 'default',
});

function address(path: string): string {
  const url = FILES[`../assets/${path}.svg`];
  if (url === undefined) throw new Error('Dessin introuvable');
  return url;
}

export function cardImage(card: Card, theme: Theme): string {
  return address(`cards/${theme.id}/${card}`);
}

export function backImage(theme: Theme): string {
  return address(`cards/${theme.id}/back`);
}

export function sceneryImage(theme: Theme): string {
  return address(`sceneries/${theme.id}`);
}

/**
 * Charge tous les dessins de ces univers, toujours dans l'ordre de THEMES : ni la main, ni les cartes
 * jouées, ni la place des joueurs ne changent les demandes envoyées. Garder les images rendues : tant
 * qu'elles existent, les afficher ne relance pas de demande.
 * Un échec est sans conséquence : la valeur et le nom sont écrits par-dessus chaque dessin.
 */
export function preloadImages(themes: readonly Theme[]): HTMLImageElement[] {
  return THEMES.filter((theme) => themes.includes(theme))
    .flatMap((theme) => [
      ...CARDS.map((card) => cardImage(card, theme)),
      backImage(theme),
      sceneryImage(theme),
    ])
    .map((url) => {
      const image = new Image();
      image.src = url;
      return image;
    });
}
