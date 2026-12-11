import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DONE_MS } from './tokens';

describe('the check-off sequence', () => {
  it('pauses 600 ms in all (2q5Zvvqh: was 900)', () => {
    expect(DONE_MS.wash + DONE_MS.hold + DONE_MS.exit).toBe(600);
  });

  it("has layout.css's fallbacks equal to the tokens", () => {
    const css = readFileSync(new URL('../../routes/layout.css', import.meta.url), 'utf8');
    for (const [key, ms] of Object.entries(DONE_MS)) {
      const uses = [...css.matchAll(new RegExp(`var\\(--done-${key}-ms, (\\d+)ms\\)`, 'g'))];
      expect(uses.length, key).toBeGreaterThan(0);
      for (const u of uses) expect(Number(u[1]), key).toBe(ms);
    }
  });
});
