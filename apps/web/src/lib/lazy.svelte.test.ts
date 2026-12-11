import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The idle moments asked for, run by the test */
const idle: (() => void)[] = [];
vi.mock('./calm.js', () => ({ whenIdle: (fn: () => void) => idle.push(fn) }));

const flush = () => new Promise((r) => setTimeout(r, 0));

/** The page's connection, as the browser tells it */
const net = { onLine: true };
const page = new EventTarget();

describe('lazy parts', () => {
  beforeEach(() => {
    vi.resetModules();
    idle.length = 0;
    net.onLine = true;
    vi.stubGlobal('navigator', net);
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('loads a part once, however often it is asked for', async () => {
    const { part } = await import('./lazy.svelte.ts');
    const importer = vi.fn(async () => ({ default: 'Settings' }));
    const p = part(importer);
    expect(p.current).toBeNull();
    const [a, b] = await Promise.all([p.load(), p.load()]);
    expect([a, b, p.current]).toEqual(['Settings', 'Settings', 'Settings']);
    await p.load();
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('asks again after a failed load (offline before the service worker had it)', async () => {
    const { part } = await import('./lazy.svelte.ts');
    const importer = vi
      .fn<() => Promise<{ default: string }>>()
      .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
      .mockResolvedValue({ default: 'Search' });
    const p = part(importer);
    await expect(p.load()).rejects.toThrow('Failed to fetch');
    expect(p.current).toBeNull();
    expect(await p.load()).toBe('Search');
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('prefetches every part, one per idle moment, past failures, once', async () => {
    const { part, prefetchParts } = await import('./lazy.svelte.ts');
    const order: string[] = [];
    const make = (name: string, fail = false) =>
      part(async () => {
        order.push(name);
        if (fail) throw new Error('offline');
        return { default: name };
      });
    const parts = [make('a'), make('b', true), make('c')];
    prefetchParts();
    prefetchParts();
    expect(idle).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      idle.shift()!();
      await flush();
    }
    expect(order).toEqual(['a', 'b', 'c']);
    expect(idle).toHaveLength(0);
    expect(parts.map((p) => p.current)).toEqual(['a', null, 'c']);
  });

  it('prefetches the parts opened from the keyboard first', async () => {
    const { part, prefetchParts } = await import('./lazy.svelte.ts');
    const order: string[] = [];
    const make = (name: string, first = false) =>
      part(
        async () => {
          order.push(name);
          return { default: name };
        },
        { first },
      );
    make('editor');
    make('search', true);
    make('trash');
    prefetchParts();
    for (let i = 0; i < 3; i++) {
      idle.shift()!();
      await flush();
    }
    expect(order).toEqual(['search', 'editor', 'trash']);
  });

  it("waits to be back online when offline with nothing serving the files (a failed import() can't be retried)", async () => {
    const { part } = await import('./lazy.svelte.ts');
    net.onLine = false;
    const importer = vi.fn(async () => ({ default: 'Drafts' }));
    const p = part(importer);
    const loaded = p.load();
    await flush();
    expect(importer).not.toHaveBeenCalled();
    net.onLine = true;
    page.dispatchEvent(new Event('online'));
    expect(await loaded).toBe('Drafts');
    expect(importer).toHaveBeenCalledTimes(1);
  });
});
