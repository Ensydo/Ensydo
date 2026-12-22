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
});
