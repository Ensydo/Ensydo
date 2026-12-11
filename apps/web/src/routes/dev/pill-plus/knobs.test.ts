import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KNOBS } from './knobs.js';

const nav = readFileSync(
  new URL('../../../lib/components/app/MobileNav.svelte', import.meta.url),
  'utf8',
);

describe('pill plus lab', () => {
  it("starts from MobileNav's own values, so an untouched lab (As built) shows the bar as it ships", () => {
    // (Mapped by cssVars, not read as such: Button width's "fill", the gap's overlap)
    const mapped = new Set(['--pill-side-w', '--pill-gap']);
    for (const k of KNOBS) {
      if (mapped.has(k.name)) continue;
      // (Its fallback, or the fallback of the variable it falls back to: var(--a, var(--b, 5px)))
      const found = [
        ...nav.matchAll(new RegExp(`var\\(${k.name},\\s*(?:var\\(--[\\w-]+,\\s*)?([^,)]+)`, 'g')),
      ].map((m) => parseFloat(m[1]!));
      // (Read by the script: knob('--x', 500); the inset: `|| 0`)
      for (const m of nav.matchAll(new RegExp(`knob\\('${k.name}', ([\\d.]+)\\)`, 'g')))
        found.push(parseFloat(m[1]!));
      if (nav.includes(`getPropertyValue('${k.name}')) || 0`)) found.push(0);
      // (Softness falls back to each theme's --pp-blur-base)
      if (k.name === '--pp-sh-blur')
        for (const m of nav.matchAll(/--pp-blur-base:\s*([\d.]+)px/g))
          found.push(parseFloat(m[1]!));
      const known = found.filter((f) => !Number.isNaN(f));
      expect.soft(known.length, `${k.name} in MobileNav`).toBeGreaterThan(0);
      expect.soft(known, k.name).toEqual(known.map(() => k.value));
    }
  });

  it('overlaps the buttons by the gap below 0', () => {
    const gap = KNOBS.find((k) => k.name === '--pill-gap')!;
    const squeeze = [...nav.matchAll(/var\(--pp-squeeze,\s*([^,)]+)/g)].map((m) =>
      parseFloat(m[1]!),
    );
    expect(squeeze.length).toBeGreaterThan(0);
    for (const s of squeeze) expect(s).toBe(Math.min(0, gap.value));
  });
});
