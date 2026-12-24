// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CloseReason, ConnectFailure } from './game/game-connector';
import {
  FakeConnector,
  FINISHED,
  PLAYING,
  REVEALING,
  WAITING,
  watchConsole,
} from './game/test-helpers';

// Lance le vrai main.tsx, StrictMode compris. Seul le réseau est remplacé.

const fake = vi.hoisted((): { connector: unknown } => ({ connector: null }));
vi.mock('./game/game-connector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./game/game-connector')>()),
  createGameConnector: () => fake.connector,
}));
vi.mock('./StatusPanel', () => ({ StatusPanel: () => null }));

const KEY = 'c0ffee00'.repeat(4);
const NICKNAME = 'Zorglub_42';
const NAME = 'slayers-remains:seat';
let connector: FakeConnector;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  // act() le demande quand le rendu ne passe pas par Testing Library.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  sessionStorage.clear();
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  connector = new FakeConnector();
  fake.connector = connector;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openPage = () => act(() => import('./main'));

function saveTab(): void {
  sessionStorage.setItem(
    NAME,
    JSON.stringify({ code: 'K7M2QX', seatKey: KEY, nickname: NICKNAME, theme: 2 }),
  );
}

function click(name: string): void {
  const button = [...document.querySelectorAll('button')].find(
    (element) => element.textContent === name,
  );
  if (!button) throw new Error(`Bouton « ${name} » introuvable`);
  act(() => button.click());
}

function fill(id: string, value: string): void {
  const input = document.getElementById(id);
  if (!input) throw new Error(`Champ « ${id} » introuvable`);
  fireEvent.change(input, { target: { value } });
}

test.each([
  ['sans pseudo', { theme: 2 }],
  ['sans univers', { nickname: NICKNAME }],
])('une place enregistrée %s est oubliée', async (_case, rest) => {
  const text = JSON.stringify({ code: 'K7M2QX', seatKey: KEY, ...rest });
  sessionStorage.setItem(NAME, text);
  localStorage.setItem(NAME, text);
  await openPage();
  expect(connector.attempts).toHaveLength(0);
  expect(document.querySelector('h1')?.textContent).toBe('Slayers Remains');
  expect(document.body.textContent).not.toContain('Reprendre la partie');
});

test('un rafraîchissement reprend la partie une seule fois', async () => {
  saveTab();
  await openPage();
  expect(connector.attempts).toHaveLength(1);
  expect(connector.last).toMatchObject({
    code: 'K7M2QX',
    seatKey: KEY,
    nickname: NICKNAME,
    theme: 2,
  });
  expect(document.querySelector('h1')?.textContent).toBe('Retour dans ta partie…');
});

const enter = (game = WAITING) => act(() => connector.last.enter(game));
const fail = (failure: ConnectFailure) => act(() => connector.last.fail(failure));

async function enterThenClose(reason: CloseReason): Promise<void> {
  await enter();
  act(() => connector.last.close(reason));
}

/** Trois façons d'ouvrir une connexion avec KEY. */
const WAYS = {
  reprendre: async () => {
    saveTab();
    await openPage();
  },
  créer: async () => {
    drawKey();
    await openPage();
    fill('nickname', NICKNAME);
    click('Créer une partie');
  },
  rejoindre: async () => {
    drawKey();
    await openPage();
    fill('nickname', NICKNAME);
    fill('invite-code', 'K7M2QX');
    click('Rejoindre');
  },
};

/** Le prochain tirage au hasard donne KEY. */
function drawKey(): void {
  vi.stubGlobal('crypto', {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.set(Array.from({ length: 16 }, (_, i) => parseInt(KEY.slice(i * 2, i * 2 + 2), 16)));
      return bytes;
    },
  });
}

const STEPS: Record<string, () => Promise<void> | void> = {
  connexion: () => undefined,
  attente: () => enter(),
  partie: () => enter(PLAYING),
  révélation: () => enter(REVEALING),
  fin: () => enter(FINISHED),
  'code inconnu': () => fail('NOT_FOUND'),
  'entrée refusée': () => fail('REFUSED'),
  'serveur injoignable': () => fail('UNREACHABLE'),
  'place reprise': () => enterThenClose('REPLACED'),
  'salon fermé': () => enterThenClose('ROOM_CLOSED'),
  départ: () => enterThenClose('LEFT'),
  coupure: () => enterThenClose('LOST'),
  'retour après une coupure': async () => {
    await enterThenClose('LOST');
    await enter();
  },
};

describe.each(Object.entries(WAYS))('ni la clé ni le pseudo ne fuitent : %s', (_way, open) => {
  test.each(Object.entries(STEPS))('%s', async (_step, reach) => {
    const consoleText = watchConsole();
    // Toutes les valeurs, car React réécrit parfois le titre juste après.
    const setTitle = vi.spyOn(document, 'title', 'set');

    await open();
    expect(connector.last).toMatchObject({ seatKey: KEY, nickname: NICKNAME });
    await reach();
    // Une seconde vue de la même phase, comme chaque seconde du minuteur : le titre n'est pas réécrit.
    act(() => connector.last.events.onGame({ ...PLAYING, secondsLeft: 31 }));
    act(() => connector.last.events.onGame({ ...PLAYING, secondsLeft: 30 }));

    expect(setTitle).toHaveBeenCalled();
    // La clé ne doit se trouver que dans les deux stockages et la demande au connecteur.
    const places = {
      html: document.documentElement.outerHTML,
      titles: JSON.stringify([setTitle.mock.calls, document.title]),
      url: window.location.href,
      history: JSON.stringify(window.history.state),
      fields: JSON.stringify([...document.querySelectorAll('input')].map((input) => input.value)),
      console: consoleText(),
    };
    for (const [place, text] of Object.entries(places)) {
      expect(text, place).not.toContain(KEY);
    }
    // Le pseudo, lui, est public : il a sa place dans la page et dans son champ.
    for (const place of ['titles', 'url', 'history', 'console'] as const) {
      expect(places[place], place).not.toContain(NICKNAME);
    }
  });
});
