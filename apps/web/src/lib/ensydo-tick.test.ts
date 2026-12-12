import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TICK } from './ensydo-tick';

describe('the icon tick (lib/ensydo-tick.ts)', () => {
  it('is the tick of the icon StartMark draws on', () => {
    // StartMark finds the tick in static/favicon.svg by this exact markup to mask it; when the
    // icon changes without TICK, the start screen's tick no longer draws
    const favicon = readFileSync(new URL('../../static/favicon.svg', import.meta.url), 'utf8');
    expect(favicon).toContain(`<path d="${TICK}" fill="#fff"/>`);
  });
});

describe('the engraved mark (Engraving.svelte)', () => {
  it('is the icon’s mono mark', () => {
    // It carries assets/icon/mono.svg inline (a CSS mask); a new icon must reach it too
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const d = / d="([^"]+)"/.exec(read('../../../../assets/icon/mono.svg'))![1]!;
    expect(read('./components/app/Engraving.svelte')).toContain(`d=%22${d}%22`);
  });
});
