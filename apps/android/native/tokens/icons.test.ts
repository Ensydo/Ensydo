import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMOJI_OUT, emoji, LUCIDE_OUT, lucide, pathOf } from './icons.ts';

describe('the native app’s icon and emoji data', () => {
  it('is the web’s: run `pnpm icons:android` after a Lucide or emoji-mart update, or a change to the groups', () => {
    expect(readFileSync(LUCIDE_OUT, 'utf8') === lucide(), 'lucide.json is stale').toBe(true);
    expect(readFileSync(EMOJI_OUT, 'utf8') === emoji(), 'emoji.json is stale').toBe(true);
  });

  it('turns Lucide’s shapes into the paths the app draws', () => {
    expect(pathOf(['line', { x1: 4, y1: 9, x2: 20, y2: 9 }])).toBe('M4 9L20 9');
    expect(pathOf(['polyline', { points: '22 12 18 12 15 21' }])).toBe('M22 12L18 12L15 21');
    expect(pathOf(['polygon', { points: '3 3,9 3,6 8' }])).toBe('M3 3L9 3L6 8Z');
    expect(pathOf(['circle', { cx: 12, cy: 12, r: 2 }])).toBe(
      'M10 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z',
    );
    expect(pathOf(['rect', { x: 2, y: 4, width: 20, height: 16 }])).toBe('M2 4h20v16h-20Z');
    expect(pathOf(['rect', { x: 2, y: 4, width: 20, height: 16, rx: 2 }])).toBe(
      'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2Z',
    );
  });

  // Compose's PathParser reads `0 0012 2` as other numbers: basketball, brain, leaf… drew broken
  it('writes the flags of an arc apart, for Compose', () => {
    expect(pathOf(['path', { d: 'M2 12A10 10 0 0012 2' }])).toBe('M2 12A10 10 0 0 0 12 2');
    expect(pathOf(['path', { d: 'm4 4a1.5 1.5 0 00-2.474-1.561.5.5 0 01.471.666l-9 9z' }])).toBe(
      'm4 4a1.5 1.5 0 0 0 -2.474 -1.561 .5 .5 0 0 1 .471 .666l-9 9z',
    );
    const { icons } = JSON.parse(lucide()) as { icons: Record<string, string[]> };
    const arcs = Object.values(icons).flatMap((paths) =>
      paths.flatMap((d) => [...d.matchAll(/[aA]([^a-zA-Z]*)/g)].map((m) => m[1]!.trim())),
    );
    expect(arcs.length).toBeGreaterThan(1000);
    // Whole arcs of seven values, their flags each a value of its own
    const bad = arcs.filter((a) => {
      const v = a.split(' ');
      return v.length % 7 !== 0 || v.some((n, i) => [3, 4].includes(i % 7) && !/^[01]$/.test(n));
    });
    expect(bad).toEqual([]);
  });
});
