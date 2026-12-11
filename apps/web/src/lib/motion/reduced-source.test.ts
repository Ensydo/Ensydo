import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every .svelte, .ts and .css file under src/ */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'paraglide' ? [] : sources(path);
    return /\.(svelte|ts|css)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Where the system's setting is read: they set or show `<html data-motion>`. */
const READERS = [
  'lib/appearance.ts',
  'lib/motion/tokens.ts',
  'lib/components/app/settings/AppearancePage.svelte',
];

describe('reduced motion', () => {
  // Animations off in Settings › Appearance is the system's reduced motion (SspSDFHN): everything
  // reads `reducedMotion()` or `html[data-motion]`, or the setting misses it.
  it('is read from <html data-motion>, not the media query', () => {
    const src = join(import.meta.dirname, '../..');
    const found = sources(src)
      .map((file) => file.slice(src.length + 1))
      .filter((file) => !READERS.includes(file))
      .filter((file) => readFileSync(join(src, file), 'utf8').includes('prefers-reduced-motion'));
    expect(found).toEqual([]);
  });
});
