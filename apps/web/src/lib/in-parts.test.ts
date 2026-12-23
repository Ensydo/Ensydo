import { afterEach, expect, it, vi } from 'vitest';
import { inParts, PART } from './in-parts';

afterEach(() => vi.unstubAllGlobals());

const items = Array.from({ length: 2 * PART + 5 }, (_, i) => i);

/** A page whose frames are drawn by hand */
function page(visibilityState: string) {
  const frames: (() => void)[] = [];
  vi.stubGlobal('document', { visibilityState });
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  return frames;
}

it('leaves a frame between the parts, and before the first', async () => {
  const frames = page('visible');
  const parts: number[] = [];
  const all = inParts(items, (part) => {
    parts.push(part.length);
    return part.filter((i) => i % 100 === 0);
  });
  expect(parts).toEqual([]);
  for (const done of [[PART], [PART, PART], [PART, PART, 5]]) {
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    frames.shift()!();
    await vi.waitFor(() => expect(parts).toEqual(done));
  }
  expect(await all).toEqual([0, 100, 200]);
});

it('waits for no frame while the page is hidden', async () => {
  const frames = page('hidden');
  expect(await inParts(items, (part) => part)).toEqual(items);
  expect(frames).toEqual([]);
});
