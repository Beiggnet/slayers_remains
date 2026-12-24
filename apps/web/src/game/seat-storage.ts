import { checkNickname, THEME_COUNT } from '@slayers-remains/shared';
import { isInviteCode } from './invite-code';

/** Place d'un joueur dans une partie. `seatKey` est secrète : elle suffit pour prendre la place. */
export interface SavedSeat {
  code: string;
  seatKey: string;
  /** Le serveur l'exige à chaque connexion, même au retour. */
  nickname: string;
  /** Numéro de l'univers. Un invité coupé avant le début reprend une place neuve : il le renvoie. */
  theme: number;
}

/**
 * L'onglet garde la partie qu'il affiche, pour la retrouver après un rafraîchissement. Le navigateur
 * garde la dernière partie, pour la reprendre après la fermeture de l'onglet.
 */
export interface SeatStorage {
  readTab(): SavedSeat | null;
  readBrowser(): SavedSeat | null;
  /** Faux si le navigateur refuse l'enregistrement. */
  saveTab(seat: SavedSeat): boolean;
  saveBrowser(seat: SavedSeat): boolean;
  clearTab(): void;
  /** N'efface que cette place : un autre onglet a pu en enregistrer une autre. */
  clearBrowser(seatKey: string): void;
}

const STORAGE_KEY = 'slayers-remains:seat';
const SEAT_KEY = /^[0-9a-f]{32}$/;

export function createSeatStorage(): SeatStorage {
  // Des fonctions, car le simple accès à window.localStorage peut lever une erreur.
  const tab = () => window.sessionStorage;
  const browser = () => window.localStorage;

  return {
    readTab: () => read(tab),
    readBrowser: () => read(browser),
    saveTab: (seat) => save(tab, seat),
    saveBrowser: (seat) => save(browser, seat),
    clearTab: () => clear(tab),
    clearBrowser(seatKey) {
      if (read(browser)?.seatKey === seatKey) clear(browser);
    },
  };
}

function read(getStorage: () => Storage): SavedSeat | null {
  try {
    const text = getStorage().getItem(STORAGE_KEY);
    if (text === null) return null;
    const seat = parseSeat(text);
    if (seat === null) clear(getStorage);
    return seat;
  } catch {
    return null;
  }
}

function save(getStorage: () => Storage, { code, seatKey, nickname, theme }: SavedSeat): boolean {
  try {
    getStorage().setItem(STORAGE_KEY, JSON.stringify({ code, seatKey, nickname, theme }));
    return true;
  } catch {
    return false;
  }
}

function clear(getStorage: () => Storage): void {
  try {
    getStorage().removeItem(STORAGE_KEY);
  } catch {
    // Stockage bloqué : rien n'y a été écrit.
  }
}

/** Le joueur peut modifier son stockage : une valeur mal formée est refusée. */
function parseSeat(text: string): SavedSeat | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  if (!('code' in value) || !('seatKey' in value) || !('nickname' in value)) return null;
  if (!('theme' in value)) return null;
  const { code, seatKey, nickname, theme } = value;
  if (typeof code !== 'string' || !isInviteCode(code)) return null;
  if (typeof seatKey !== 'string' || !SEAT_KEY.test(seatKey)) return null;
  if (typeof nickname !== 'string') return null;
  if (typeof theme !== 'number' || !Number.isInteger(theme)) return null;
  if (theme < 0 || theme >= THEME_COUNT) return null;
  const check = checkNickname(nickname);
  return 'nickname' in check ? { code, seatKey, nickname: check.nickname, theme } : null;
}
