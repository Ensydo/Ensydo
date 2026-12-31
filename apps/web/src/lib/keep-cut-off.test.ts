import { MemoryStorage } from '@ensydo/kernel';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepBegins, keepWasCutOff } from './keep-cut-off';

let held: string[];
beforeEach(() => {
  held = [];
  vi.stubGlobal('navigator', {
    locks: {
      request: async (name: string, _: unknown, run: () => Promise<void>) => {
        held.push(name);
        await run();
        held.splice(held.indexOf(name), 1);
      },
      query: () => Promise.resolve({ held: held.map((name) => ({ name })) }),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('is cut off only when it began and neither ended nor still runs', async () => {
  const engine = { storage: new MemoryStorage() } as never;
  expect(await keepWasCutOff(engine)).toBe(false);
  const end = await keepBegins(engine);
  expect(await keepWasCutOff(engine)).toBe(false);
  // The page is closed: its locks go.
  held = [];
  expect(await keepWasCutOff(engine)).toBe(true);
  await end(true);
  expect(await keepWasCutOff(engine)).toBe(false);
});

it('stays cut off when it stopped, until one goes through', async () => {
  const engine = { storage: new MemoryStorage() } as never;
  await (
    await keepBegins(engine)
  )(false);
  expect(await keepWasCutOff(engine)).toBe(true);
  await (
    await keepBegins(engine)
  )(true);
  expect(await keepWasCutOff(engine)).toBe(false);
});

it('stays noted while one in another tab still runs', async () => {
  const engine = { storage: new MemoryStorage() } as never;
  await keepBegins(engine);
  await (
    await keepBegins(engine)
  )(true);
  expect(await keepWasCutOff(engine)).toBe(false);
  // That tab is closed in the middle.
  held = [];
  expect(await keepWasCutOff(engine)).toBe(true);
});

it('holds nothing when it could not be noted', async () => {
  const storage = new MemoryStorage();
  vi.spyOn(storage, 'setMeta').mockRejectedValue(new Error('full'));
  await expect(keepBegins({ storage } as never)).rejects.toThrow('full');
  expect(held).toEqual([]);
});
