import martialArtsPortal from '../assets/portals/martial-arts.svg';
import medievalPortal from '../assets/portals/medieval.svg';
import sciFiPortal from '../assets/portals/sci-fi.svg';
import westernPortal from '../assets/portals/western.svg';

/** Même identifiant dans themes.css et dans le navigateur du joueur. */
export type ThemeId = 'medieval' | 'sci-fi' | 'western' | 'martial-arts';

export interface Theme {
  id: ThemeId;
  name: string;
  description: string;
  portal: string;
}

export const DEFAULT_THEME: Theme = {
  id: 'medieval',
  name: 'Médiéval',
  description: 'Un château de pierre grise.',
  portal: medievalPortal,
};

/** Dans l'ordre d'affichage. Le rang sert de numéro auprès du serveur : ne pas changer l'ordre. */
export const THEMES: readonly Theme[] = [
  DEFAULT_THEME,
  {
    id: 'sci-fi',
    name: 'Sci-fi',
    description: 'Un vaisseau spatial éclairé aux néons roses.',
    portal: sciFiPortal,
  },
  {
    id: 'western',
    name: 'Western',
    description: "La grand-rue d'une ville du Far West.",
    portal: westernPortal,
  },
  {
    id: 'martial-arts',
    name: 'Arts martiaux',
    description: 'Un ring bleu nuit.',
    portal: martialArtsPortal,
  },
];

export function themeNumber(theme: Theme): number {
  return THEMES.indexOf(theme);
}

export function themeByNumber(number: number): Theme {
  return THEMES[number] ?? DEFAULT_THEME;
}
