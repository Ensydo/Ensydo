import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// When an open web page reloads into a new version its service worker brought (4xV0Ca4a): never
// right after a start or on a short switch away, only after a long time away or when the server
// no longer syncs with it.
vi.mock('$app/env', () => ({ version: 'v1' }));
vi.mock('./i18n', () => ({ m: { update_reload: () => '', update_reload_short: () => '' } }));
const reloadPage = vi.fn();
vi.mock('./native/platform', () => ({
  reloadPage: () => reloadPage(),
  reachable: () => Promise.resolve(),
}));
const feedback = vi.hoisted(() => ({ update: null as unknown }));
vi.mock('./feedback.svelte', () => ({ feedback }));

/** The page's service worker container: `take()` is a new worker taking over */
function fakeWorkers(controlled: boolean) {
  const target = new EventTarget();
  const posted: unknown[] = [];
  const update = vi.fn(async () => {});
  const controller = { postMessage: (msg: unknown) => posted.push(msg) };
  const container = Object.assign(target, {
    controller: controlled ? controller : null,
    getRegistration: async () => ({ update }),
  });
  return {
    container,
    posted,
    update,
    take() {
      container.controller = controller;
      target.dispatchEvent(new Event('controllerchange'));
    },
  };
}

let visibility: 'visible' | 'hidden' = 'visible';
let doc = new EventTarget();
let sw: ReturnType<typeof fakeWorkers>;

async function start({ controlled = true, hidden = false } = {}) {
  visibility = hidden ? 'hidden' : 'visible';
  sw = fakeWorkers(controlled);
  vi.stubGlobal('navigator', { serviceWorker: sw.container });
  vi.resetModules();
  const update = await import('./update');
  update.reloadOnUpdate();
  return update;
}

const setVisibility = (state: 'visible' | 'hidden') => {
  visibility = state;
  doc.dispatchEvent(new Event('visibilitychange'));
};

/** Lets the reload's wait for unsaved text (a resolved promise) and its timers run */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  reloadPage.mockClear();
  feedback.update = null;
  doc = new EventTarget();
  const store = new Map<string, string>();
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
    addEventListener: doc.addEventListener.bind(doc),
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { pathname: '/today' });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a new version taking over an open page', () => {
  it('leaves a page just started alone, and offers to reload in the menu', async () => {
    await start();
    sw.take();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reloadPage).not.toHaveBeenCalled();
    expect(feedback.update).not.toBeNull();
  });

  it('leaves a page hidden at the time alone', async () => {
    await start({ hidden: true });
    sw.take();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('keeps it on a short switch away', async () => {
    const { AWAY_MS } = await start();
    sw.take();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(AWAY_MS - 60_000);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(AWAY_MS);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('reloads it as it comes back after a long time away (its timers stopped meanwhile)', async () => {
    const { AWAY_MS } = await start();
    sw.take();
    setVisibility('hidden');
    // A phone freezes a page in the background: no timer runs until it's back.
    vi.setSystemTime(Date.now() + AWAY_MS);
    setVisibility('visible');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads a tab left in the background that long while it is still there', async () => {
    const { AWAY_MS } = await start();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // It arrives while the tab is hidden: the time away counts from when it was hidden.
    sw.take();
    await vi.advanceTimersByTimeAsync(AWAY_MS - 10 * 60_000 - 1000);
    expect(reloadPage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(visibility).toBe('hidden');
  });

  it('is the same version when it is the first worker of the page', async () => {
    const { AWAY_MS } = await start({ controlled: false });
    expect(sw.posted).toEqual([]);
    sw.take();
    // That first worker hears which version the page runs (the page couldn't tell it before).
    expect(sw.posted).toEqual([{ type: 'page', version: 'v1' }]);
    setVisibility('hidden');
    vi.setSystemTime(Date.now() + AWAY_MS);
    setVisibility('visible');
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();
    expect(feedback.update).toBeNull();
  });
});

it("a page tells its worker which version it runs as it starts, so that version's files stay", async () => {
  await start();
  expect(sw.posted).toEqual([{ type: 'page', version: 'v1' }]);
});

describe('the server refusing to sync with the version', () => {
  it('reloads a page a newer version already took over', async () => {
    const { serverRefused } = await start();
    sw.take();
    serverRefused();
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('else asks for a newer version, which reloads it as it takes over', async () => {
    const { serverRefused } = await start();
    await vi.advanceTimersByTimeAsync(5000);
    sw.update.mockClear();
    serverRefused();
    await settle();
    expect(sw.update).toHaveBeenCalledTimes(1);
    expect(reloadPage).not.toHaveBeenCalled();
    // Every sync after is refused too: asked once.
    serverRefused();
    await settle();
    expect(sw.update).toHaveBeenCalledTimes(1);
    sw.take();
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads at most once a minute (a server ahead of every version)', async () => {
    const first = await start();
    sw.take();
    first.serverRefused();
    await settle();
    // The reloaded page, still too old.
    const second = await start();
    sw.take();
    second.serverRefused();
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('offers the update when it reloaded less than a minute ago (LvfQ3dSJ)', async () => {
    const { serverRefused } = await start();
    serverRefused();
    // app.html's script reloaded the page as it started.
    sessionStorage.setItem('ensydo:reloaded', String(Date.now()));
    sw.take();
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();
    expect(feedback.update).not.toBeNull();
  });

  it('does nothing where the page does not update this way (the Android app)', async () => {
    vi.resetModules();
    const { serverRefused } = await import('./update');
    serverRefused();
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

describe('a file of the version that fails to load', () => {
  /** What Vite does with a failed `import()`: its event with the error, then the error itself */
  const failing = (error: Error) => async (): Promise<{ default: string }> => {
    window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: error }));
    throw error;
  };

  it('reloads the page when the part is wanted, at most once a minute', async () => {
    await start();
    const { part } = await import('./lazy.svelte');
    const search = part(failing(new TypeError('gone')));
    await expect(search.load()).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
    await expect(search.load()).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone when it was only loaded ahead, until it is wanted', async () => {
    await start();
    const { part } = await import('./lazy.svelte');
    const search = part(failing(new TypeError('gone')));
    await expect(search.ahead()).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();
    // Wanted and failing still, even with the same error (a module that throws as it runs).
    await expect(search.load()).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('leaves the page alone for a stylesheet that was only loaded ahead, too', async () => {
    await start();
    const { part } = await import('./lazy.svelte');
    const settings = part(failing(new Error('Unable to preload CSS for /settings.css')));
    await expect(settings.ahead()).rejects.toThrow('Unable to preload CSS');
    await settle();
    expect(reloadPage).not.toHaveBeenCalled();
    await expect(settings.load()).rejects.toThrow('Unable to preload CSS');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads when the part is wanted while it was still loading ahead', async () => {
    await start();
    const { part } = await import('./lazy.svelte');
    const search = part(failing(new TypeError('gone')));
    const ahead = search.ahead();
    const wanted = search.load();
    await expect(ahead).rejects.toThrow('gone');
    await expect(wanted).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads when one of two parts sharing the stylesheet that failed is wanted', async () => {
    await start();
    const { part } = await import('./lazy.svelte');
    // Vite asks once for a stylesheet two parts need at the same time: both get its error.
    const error = new Error('Unable to preload CSS for /select.css');
    const settings = part(failing(error));
    const search = part(failing(error));
    const all = [settings.load(), search.ahead()];
    for (const p of all) await expect(p).rejects.toThrow('Unable to preload CSS');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  // `import('./groups').then((g) => g.sync())`: Vite sends what the `.then` threw through its event too.
  it('leaves the page alone when the file loaded and what it did then failed (wfgdxuBA)', async () => {
    await start();
    const { NetworkError } = await import('@ensydo/client');
    for (const error of [new NetworkError('Failed to fetch'), new Error('groups: 503')]) {
      await expect(failing(error)()).rejects.toThrow(error.message);
      await settle();
    }
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('reloads for any other file', async () => {
    await start();
    await expect(failing(new TypeError('gone'))()).rejects.toThrow('gone');
    await settle();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

it("stores what's being typed before the reload app.html asks for (LvfQ3dSJ)", async () => {
  await start();
  const asked = new Event('ensydo:reload', { cancelable: true });
  // Taken over: app.html doesn't reload by itself.
  expect(window.dispatchEvent(asked)).toBe(false);
  expect(reloadPage).toHaveBeenCalledTimes(1);
});
