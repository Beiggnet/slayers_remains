import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** Contrôles communs à tous les dessins : aucun ne doit pouvoir agir, ni appeler un autre site. */
export function checkDrawings(paths: string[]): void {
  describe.each(paths)('%s', (path) => {
    const svg = readFileSync(path, 'utf8');

    test("n'exécute rien, ne charge rien et ne bouge pas", () => {
      expect(svg).not.toMatch(
        /<\s*(script|foreignObject|a|image|iframe|style|use|animate\w*|set)\b/i,
      );
      expect(svg).not.toMatch(
        /<!|<\?|\son\w+\s*=|\bhref\s*=|javascript:|data:|@import|@keyframes/i,
      );
      // url(#…) ne vise que le fichier lui-même.
      expect(svg).not.toMatch(/url\(\s*(?!#)/i);
      expect(svg.match(/https?:[^"\s<]*/g)?.sort()).toEqual([
        'http://c2pa.org/manifest',
        'http://www.w3.org/2000/svg',
      ]);
    });

    test('garde sa marque de provenance', () => {
      expect(svg).toMatch(
        /<metadata><c2pa:manifest>[\w+/]{1000,}={0,2}<\/c2pa:manifest><\/metadata>/,
      );
    });
  });
}
