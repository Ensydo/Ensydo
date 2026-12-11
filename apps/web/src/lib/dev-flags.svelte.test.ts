import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devFlag, devFlags } from './dev-flags.svelte';

/** Every .svelte and .ts file under src/ but tests, the flags' own and labs (they set flags) */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory())
      return e.name === 'paraglide' || path.endsWith('routes/dev') ? [] : sources(path);
    return /\.(svelte|ts)$/.test(e.name) &&
      !e.name.endsWith('.test.ts') &&
      e.name !== 'dev-flags.svelte.ts'
      ? [path]
      : [];
  });
}

describe('devFlag', () => {
  it('is off by default and listed for Settings › Developer', () => {
    const flag = devFlag('test-off', 'Test', 'A test flag.', 'B4K0HZLo');
    expect(flag.on()).toBe(false);
    expect(devFlags).toContain(flag);
  });

  it('refuses a name used twice', () => {
    devFlag('test-twice', 'Test', 'A test flag.', 'B4K0HZLo');
    expect(() => devFlag('test-twice', 'Other', 'Another.', 'B4K0HZLo')).toThrow(/twice/);
  });

  // n232y15P: search by meaning's on/off setting was stored as `ensydo:meaning-search`, the flag's
  // own key (turning it off in Settings › Assist turned the flag off and the page went away), and
  // asked reports' queue as `ensydo:asked-reports` (sending the queue turned its flag off).
  it('shares its stored key with no other setting', () => {
    const src = join(import.meta.dirname, '..');
    const keys = new Set(devFlags.map((f) => `ensydo:${f.name}`));
    const found = sources(src).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/['"`](ensydo:[\w-]+)['"`]/g)]
        .filter((m) => keys.has(m[1]!))
        .map((m) => `${file.slice(src.length + 1)}: ${m[1]}`),
    );
    expect(found).toEqual([]);
  });
});
