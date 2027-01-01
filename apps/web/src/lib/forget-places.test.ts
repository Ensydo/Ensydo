import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const page = { url: new URL('https://app.test/') };
  const gone: { url: string; opts: unknown }[] = [];
  return {
    page,
    gone,
    goto: async (url: string, opts: unknown) => {
      gone.push({ url, opts });
      page.url = new URL(url, page.url);
    },
  };
});
vi.mock('$app/state', () => ({ page: h.page }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$app/paths', () => ({
  resolve: (_route: string, p: { path: string }) => `/${p.path}`,
}));

import { forgetAccountNotes, forgetAddress, forgetPlaces } from './forget-places';
import { VIEW_KEY } from './workspace/views';

/** A Cache Storage with a few caches of paths, enough for forgetPlaces. */
function cacheStorage(contents: Record<string, string[]>) {
  const caches = new Map(Object.entries(contents).map(([k, v]) => [k, new Set(v)]));
  return {
    paths: (name: string) => [...(caches.get(name) ?? [])],
    keys: async () => [...caches.keys()],
    open: async (name: string) => ({
      keys: async () =>
        [...(caches.get(name) ?? [])].map((p) => new Request(`https://app.test${p}`)),
      delete: async (req: Request) => caches.get(name)!.delete(new URL(req.url).pathname),
    }),
  };
}

afterEach(() => vi.unstubAllGlobals());

/**
 * Signing out deletes the account's data from the device (privacy note): the last view, the last
 * tasks view, To schedule's filters and the folded groups name tags (`tag:therapy`), and the service worker keeps
 * the shell under the addresses shown (`/tag/therapy`), so they go too.
 */
describe('forgetPlaces', () => {
  it('drops the recent searches: their words and tags are the account’s', async () => {
    const stored = new Map<string, string>([
      ['ensydo:recent-searches', '["#therapy dr. x"]'],
      ['ensydo:theme', 'dark'],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    vi.stubGlobal('caches', undefined);
    await forgetPlaces();
    expect([...stored.keys()]).toEqual(['ensydo:theme']);
  });

  it('drops the views, plan filters and remembered addresses the account left', async () => {
    const stored = new Map<string, string>([
      [VIEW_KEY, 'tag:therapy'],
      ['ensydo:last-tasks-view', 'tag:therapy'],
      ['ensydo:calendar-plan-filters', '{"lists":[],"tags":["therapy"],"priority":0}'],
      // A tag group folded in Today grouped by tag (TaskGroups' fold key, arrange's `#<tag>`).
      ['ensydo:collapsed-sections', '["today:tag:#therapy"]'],
      // A tag's Completed choice, kept by its name (model.svelte.ts's `#doneKey`).
      ['ensydo:view-done', '{"tag:therapy":{"showDone":true,"doneSection":false}}'],
      ['ensydo:theme', 'dark'],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    const caches = cacheStorage({
      'shell-1.0.0': ['/', '/tag/therapy', '/l/abc/t/def', '/today', '/_app/immutable/x.js'],
      ocr: ['/tag/x'],
    });
    vi.stubGlobal('caches', caches);

    await forgetPlaces();

    expect([...stored.keys()]).toEqual(['ensydo:theme']);
    // Plain views name nothing: they stay, so a start there still works offline.
    expect(caches.paths('shell-1.0.0')).toEqual(['/', '/today', '/_app/immutable/x.js']);
    expect(caches.paths('ocr')).toEqual(['/tag/x']);
  });

  it('still clears storage without Cache Storage (no secure context, older apps)', async () => {
    const stored = new Map([[VIEW_KEY, 'tag:therapy']]);
    vi.stubGlobal('localStorage', { removeItem: (k: string) => stored.delete(k) });
    vi.stubGlobal('caches', undefined);
    await forgetPlaces();
    expect(stored.size).toBe(0);
  });

  it('moves the page off the address it showed, so the worker is not told it again', async () => {
    // The page posts location.pathname to the worker whenever it's hidden (update.ts), also as
    // it unloads for the logout's reload; the worker's remember() then puts the shell back
    // under that address. Off a named address, the next post is `/`, which it never remembers.
    const at = { pathname: '/tag/therapy' };
    const replaced: string[] = [];
    vi.stubGlobal('location', at);
    vi.stubGlobal('history', {
      state: { k: 1 },
      replaceState: (_s: unknown, _t: string, url: string) => {
        replaced.push(url);
        at.pathname = url;
      },
    });
    vi.stubGlobal('localStorage', { removeItem: () => {} });
    const caches = cacheStorage({ 'shell-1.0.0': ['/tag/therapy'] });
    vi.stubGlobal('caches', caches);

    await forgetPlaces();

    expect(at.pathname).toBe('/');
    expect(caches.paths('shell-1.0.0')).toEqual([]);
  });

  it('leaves a plain view where it is', async () => {
    const at = { pathname: '/today' };
    const replaceState = vi.fn();
    vi.stubGlobal('location', at);
    vi.stubGlobal('history', { state: null, replaceState });
    vi.stubGlobal('localStorage', { removeItem: () => {} });
    vi.stubGlobal('caches', undefined);
    await forgetPlaces();
    expect(replaceState).not.toHaveBeenCalled();
  });
});

/**
 * Without a reload (local mode's Delete everything, a logout that doesn't start over) the next
 * person can tap Get started in the same page: its Navigation reads SvelteKit's `page.url`, which
 * the raw replaceState in forgetPlaces doesn't move, and wrote `ensydo:view = tag:<name>` back
 * from `/tag/<name>`.
 */
describe('forgetAddress', () => {
  afterEach(() => (h.gone.length = 0));

  it("moves SvelteKit's address off a named place, in place", async () => {
    h.page.url = new URL('https://app.test/tag/therapy');
    await forgetAddress();
    expect(h.page.url.pathname).toBe('/');
    expect(h.gone).toEqual([{ url: '/', opts: expect.objectContaining({ replace: true }) }]);
  });

  it('leaves plain views and the start where they are', async () => {
    for (const at of ['/', '/today']) {
      h.page.url = new URL(`https://app.test${at}`);
      await forgetAddress();
    }
    expect(h.gone).toEqual([]);
  });
});

describe('forgetAccountNotes', () => {
  it('drops what is kept under the account’s ID, and nothing else', () => {
    const kept = {
      'ensydo:last-sync:other': '1',
      'ensydo:recovery-unsaved:me': '1',
      'ensydo:theme': 'dark',
    };
    // (Its keys are its own properties, as in a browser.)
    const storage = Object.create({
      removeItem(this: Record<string, string>, key: string) {
        delete this[key];
      },
    }) as Record<string, string>;
    Object.assign(storage, kept, {
      'ensydo:last-sync:me': '1',
      'ensydo:activity-seen:me': '["a"]',
      'ensydo:profile-space:me': 'p',
    });
    vi.stubGlobal('localStorage', storage);
    forgetAccountNotes('me');
    expect({ ...storage }).toEqual(kept);
  });
});
