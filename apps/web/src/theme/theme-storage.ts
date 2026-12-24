import { DEFAULT_THEME, type Theme, THEMES } from './themes';

const STORAGE_KEY = 'slayers-remains:theme';

/** Dernier univers choisi, ou celui par défaut s'il est inconnu ou si le stockage est bloqué. */
export function readTheme(): Theme {
  try {
    const id = window.localStorage.getItem(STORAGE_KEY);
    return THEMES.find((theme) => theme.id === id) ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme.id);
  } catch {
    // Stockage bloqué : le choix dure jusqu'au rafraîchissement.
  }
}
