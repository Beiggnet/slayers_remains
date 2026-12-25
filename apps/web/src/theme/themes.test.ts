// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { THEMES } from './themes';

// Vitest vide les fichiers CSS importés : on lit leur texte.
const themesCss = readFileSync('src/theme/themes.css', 'utf8');
const indexCss = readFileSync('src/index.css', 'utf8').replace(/\/\*.*?\*\//gs, '');

/** Variables déclarées dans le bloc de ce sélecteur. */
function variablesOf(selector: string): Record<string, string> {
  const start = themesCss.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Bloc « ${selector} » introuvable`);
  const block = themesCss.slice(start, themesCss.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [
      name,
      value,
    ]),
  );
}

function luminance(color: string): number {
  if (!/^#[0-9a-f]{6}$/.test(color)) throw new Error(`Couleur illisible : ${color}`);
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const value = parseInt(color.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Contraste selon WCAG, de 1 à 21. */
function contrast(first: string, second: string): number {
  const [dark = 0, light = 0] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

test('le calcul du contraste est juste', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
  expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
});

const TEXT_PAIRS = [
  ...['text', 'accent', 'error', 'ok'].flatMap((text) => [
    [text, 'page'],
    [text, 'panel'],
  ]),
  ['on-accent', 'accent'],
] as const;
// Bordures, bouton plein et contour de focus, qui est entre deux bandes de couleur --panel.
const SHAPE_PAIRS = [
  ...['line', 'accent', 'error'].flatMap((shape) => [
    [shape, 'page'],
    [shape, 'panel'],
  ]),
  ['text', 'panel'],
] as const;

describe.each(THEMES)('$name', ({ id }) => {
  const colors = { ...variablesOf(':root'), ...variablesOf(`[data-theme='${id}']`) };
  const measure = ([front = '', back = '']: readonly string[]) =>
    contrast(colors[front] ?? '', colors[back] ?? '');

  test.each(TEXT_PAIRS)('texte %s sur %s', (...pair) => {
    expect(measure(pair)).toBeGreaterThanOrEqual(4.5);
  });

  test.each(SHAPE_PAIRS)('contour %s sur %s', (...pair) => {
    expect(measure(pair)).toBeGreaterThanOrEqual(3);
  });
});

const sheet = new CSSStyleSheet();
sheet.replaceSync(indexCss);
// Les règles d'un bloc @media comptent aussi.
const rules = [...sheet.cssRules]
  .flatMap((rule) => (rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule]))
  .filter((rule) => rule instanceof CSSStyleRule);

/** Règles d'index.css qui déclarent l'une de ces propriétés, avec leurs valeurs ('' si absente). */
function declared(...properties: string[]): string[][] {
  return rules
    .map(({ selectorText, style }) => [
      selectorText,
      ...properties.map((property) => style.getPropertyValue(property)),
    ])
    .filter(([, ...values]) => values.some((value) => value !== ''));
}

const GLOW = 'radial-gradient(closest-side, var(--sky), var(--haze) 55%, transparent)';

/*
 * Chaque règle qui change le texte ou le fond. Une ligne ajoutée ou modifiée ici doit garder un
 * couple de TEXT_PAIRS. Sans couleur, le texte garde --text ; sans fond, il est sur --page ou --panel.
 * Ce test ne voit pas quel élément est placé dans quel autre : cela se contrôle à l'écran.
 */
test('chaque règle associe un texte et un fond vérifiés', () => {
  // Les formes longues échapperaient aux lectures de « background » et de « outline ».
  expect(indexCss).not.toMatch(/background-|outline-(?!offset)/);
  expect(declared('color', 'background')).toEqual([
    [':root', '', 'var(--panel)'],
    ['.app', 'var(--text)', 'linear-gradient(var(--page), var(--panel))'],
    ['.panel', '', 'var(--panel)'],
    ['button, input[type="text"]', 'var(--text)', 'var(--panel)'],
    // Le fond du bouton principal est sur ::before.
    ['button.primary', 'var(--on-accent)', 'none'],
    ['button.primary::before', '', 'var(--accent)'],
    ['[role="alert"]', 'var(--error)', ''],
    // Aucun texte ici : seulement les dessins, et des noms qui ont leur propre fond.
    ['.portals, .portal img', '', GLOW],
    ['.portal-name', '', 'var(--panel)'],
    ['.portals label:has(:checked) .portal-name', 'var(--on-accent)', 'var(--accent)'],
    ['.invite-code', 'var(--accent)', ''],
    // Sur un décor, chaque texte garde ce fond : barre du joueur, carte, valeur et nom.
    ['.player', '', 'var(--panel)'],
    ['.pip.won', '', 'var(--accent)'],
    ['.slots li', '', 'var(--panel)'],
    ['.card', '', 'var(--panel)'],
    // Aucun texte visible sur un dos.
    ['.card-back', '', 'radial-gradient(closest-side, var(--line), var(--panel))'],
    ['.card-value', 'var(--accent)', 'var(--panel)'],
    ['.card-caption', '', 'var(--panel)'],
    ['.urgent', 'var(--error)', ''],
    ['.boost', 'var(--accent)', ''],
    [
      '.hand-cards [aria-pressed="true"] :is(.card-value, .card-caption)',
      'var(--on-accent)',
      'var(--accent)',
    ],
    ['dialog', 'var(--text)', 'var(--panel)'],
    ['dialog::backdrop', '', 'var(--shade)'],
    ['dd[data-status="ok"]', 'var(--ok)', ''],
    ['dd[data-status="error"]', 'var(--error)', ''],
  ]);
});

test('index.css ne contient aucune couleur en dehors des variables', () => {
  const values = [
    ...indexCss.matchAll(
      /[{;]\s*[\w-]*(?:color|background|border|outline|shadow)[\w-]*:\s*([^;}]+)/g,
    ),
  ].map(([, value = '']) => value.replace(/var\(--[\w-]+\)/g, ''));
  const words = values.flatMap((value) => value.match(/#\w+|\b[a-z][a-z-]*/gi) ?? []);
  // « dark » vient de color-scheme.
  expect([...new Set(words)].sort()).toEqual([
    'closest-side',
    'dark',
    'dashed',
    'linear-gradient',
    'none',
    'radial-gradient',
    'solid',
    'transparent',
  ]);
});

// Une bordure doit garder une couleur de SHAPE_PAIRS.
test('chaque règle associe une bordure à une couleur vérifiée', () => {
  // Les autres formes longues échapperaient à cette lecture.
  expect(indexCss).not.toMatch(/border-(?!bottom:|box|color:|radius:)/);
  expect(declared('border', 'border-bottom', 'border-color')).toEqual([
    ['.panel', '2px solid var(--line)', '', ''],
    ['button, input[type="text"]', '2px solid var(--accent)', '', ''],
    // La forme pleine de ::before remplace la bordure.
    ['button.primary', '', '', 'transparent'],
    ['input[aria-invalid="true"]', '', '', 'var(--error)'],
    // Aucune bordure : jsdom écrit ainsi « border: 0 ».
    ['.theme-picker', '0px', '0px', 'currentcolor'],
    ['.portal-name', '2px solid var(--line)', '', ''],
    ['.portals label:has(:checked) .portal-name', '', '', 'var(--accent)'],
    ['.pip', '2px solid var(--line)', '', ''],
    ['.pip.won', '2px solid var(--accent)', '', ''],
    ['.card', '2px solid var(--accent)', '', ''],
    ['.card-empty', '1px dashed var(--line)', '', ''],
    ['.card-back', '2px solid var(--line)', '', ''],
    ['.boost strong', '2px solid var(--accent)', '', ''],
    ['.hand-cards [aria-pressed="true"]', '6px solid var(--accent)', '', ''],
    ['button[aria-disabled="true"]', '2px dashed var(--line)', '', ''],
    ['dialog', '2px solid var(--line)', '', ''],
    ['dl > div', '', '1px solid var(--line)', ''],
  ]);
});

test('aucune transparence : elle fausserait les contrastes mesurés', () => {
  expect(indexCss + themesCss).not.toMatch(/opacity|filter|blend|mask/);
});

test('aucun style écrit dans les composants : il échapperait à ces contrôles', () => {
  const components = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
    (path) => path.endsWith('.tsx') && !path.includes('.test.'),
  );
  expect(components).toContain('App.tsx');
  for (const path of components) {
    expect(readFileSync(`src/${path}`, 'utf8'), path).not.toMatch(
      /\bstyle\s*[=:]|\.style\b|<style/,
    );
  }
});

test("les boutons, les champs et le choix de l'univers ont un contour de focus", () => {
  expect(declared('outline', 'box-shadow')).toEqual([
    // Le titre ne s'active pas. jsdom écrit « medium » pour « none ».
    ['h1:focus', 'medium', ''],
    [
      ':is(button, input[type="text"]):focus-visible, .portals label:has(:focus-visible) .portal-name',
      '3px solid var(--text)',
      '0 0 0 8px var(--panel)',
    ],
  ]);
});

test('aucune animation ni transition', () => {
  expect(indexCss + themesCss).not.toMatch(/animation|transition|@keyframes/);
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
    (path) => /\.tsx?$/.test(path) && !path.includes('.test.'),
  );
  expect(sources).toContain('App.tsx');
  for (const path of sources) {
    // Propriété d'un style JSX.
    expect(readFileSync(`src/${path}`, 'utf8'), path).not.toMatch(
      /\b(animation|transition)\w*['"]?:/,
    );
  }
});
