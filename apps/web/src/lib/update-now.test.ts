import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Update on the banner of a version the server no longer syncs with (BEDaDKMt): what each app
// does to get the new one.
const on = vi.hoisted(() => ({ native: false, desktop: false, extension: false }));
const reloadPage = vi.fn(async () => {});
vi.mock('./native/platform', () => ({
  get isNative() {
    return on.native;
  },
  get isDesktop() {
    return on.desktop;
  },
  get isExtension() {
    return on.extension;
  },
  reloadPage: () => reloadPage(),
}));
const openSite = vi.fn();
vi.mock('./site-links', () => ({
  SITE_DOWNLOADS: 'https://ensydo.com/download/',
  openSite: (url: string) => openSite(url),
}));
const feedback = vi.hoisted(() => ({
  update: null as null | { label: string; short: string; run: () => unknown },
}));
vi.mock('./feedback.svelte', () => ({ feedback }));
const play = vi.hoisted(() => ({ answer: 'unavailable' as string, offer: false }));
const checkPlayUpdate = vi.fn(async () => {
  if (play.offer) feedback.update = { label: '', short: '', run: playRun };
  return play.answer;
});
const playRun = vi.fn();
vi.mock('./native/play-update', () => ({ checkPlayUpdate: () => checkPlayUpdate() }));
const release = vi.hoisted(() => ({ found: false }));
const checkAppUpdate = vi.fn(async (..._args: unknown[]) => {
  if (release.found) feedback.update = { label: '', short: '', run: releaseRun };
  return release.found ? 'apk' : 'none';
});
const releaseRun = vi.fn();
vi.mock('./native/update', () => ({
  checkAppUpdate: (...args: unknown[]) => checkAppUpdate(...args),
}));
const reportError = vi.fn();
vi.mock('./report', () => ({ reportError: (...a: unknown[]) => reportError(...a) }));
vi.mock('@capacitor/app', () => ({ App: { getInfo: async () => ({ build: '900' }) } }));

import { downloadFor, FETCH_WAIT_MS, updateNow } from './update-now';

beforeEach(() => {
  Object.assign(on, { native: false, desktop: false, extension: false });
  Object.assign(play, { answer: 'unavailable', offer: false });
  release.found = false;
  feedback.update = null;
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('takes a new version that already waits (the account menu offer), on any app', async () => {
  const run = vi.fn();
  feedback.update = { label: '', short: '', run };
  on.desktop = true;
  await updateNow();
  expect(run).toHaveBeenCalledTimes(1);
  expect(openSite).not.toHaveBeenCalled();
});

/** The page's service worker container; `take()`: the new worker takes over the page */
function workers(reg: { update: () => Promise<unknown>; installing?: unknown }) {
  const target = new EventTarget();
  return {
    container: Object.assign(target, { getRegistration: async () => reg }),
    take: () => target.dispatchEvent(new Event('controllerchange')),
  };
}

describe('the web app', () => {
  it('has its service worker fetch the new version, then reloads into it', async () => {
    const order: string[] = [];
    const update = vi.fn(async () => void order.push('update'));
    reloadPage.mockImplementation(async () => void order.push('reload'));
    vi.stubGlobal('navigator', { serviceWorker: workers({ update }).container });
    await updateNow();
    expect(order).toEqual(['update', 'reload']);
  });

  it('reloads only once the new worker took over: before that, the old one would answer', async () => {
    vi.useFakeTimers();
    const reg = { update: async () => void (reg.installing = {}), installing: null as unknown };
    const sw = workers(reg);
    vi.stubGlobal('navigator', { serviceWorker: sw.container });
    const done = updateNow();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reloadPage).not.toHaveBeenCalled();
    sw.take();
    await done;
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('reloads anyway when the worker takes too long, or there is none', async () => {
    vi.useFakeTimers();
    const update = () => new Promise(() => {});
    vi.stubGlobal('navigator', { serviceWorker: workers({ update }).container });
    const done = updateNow();
    await vi.advanceTimersByTimeAsync(FETCH_WAIT_MS);
    await done;
    expect(reloadPage).toHaveBeenCalledTimes(1);

    vi.stubGlobal('navigator', {});
    await updateNow();
    expect(reloadPage).toHaveBeenCalledTimes(2);
  });
});

it('a waiting version that fails to start leads to the download instead (an app)', async () => {
  on.desktop = true;
  feedback.update = { label: '', short: '', run: () => Promise.reject(new Error('no')) };
  await expect(updateNow()).resolves.toBeUndefined();
  expect(reportError).toHaveBeenCalledWith('update now', expect.any(Error));
  expect(openSite).toHaveBeenCalledWith(expect.stringMatching(/download\/#linux$/));
});

it("opens the desktop app's and the extension's download: they can't update themselves", async () => {
  on.desktop = true;
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron' });
  await updateNow();
  expect(openSite).toHaveBeenLastCalledWith('https://ensydo.com/download/#windows');
  expect(reloadPage).not.toHaveBeenCalled();
  on.desktop = false;
  on.extension = true;
  await updateNow();
  expect(openSite).toHaveBeenLastCalledWith('https://ensydo.com/download/#extension');
});

it('names the download for the system the desktop app runs on', () => {
  const desktop = { desktop: true, extension: false };
  expect(downloadFor(desktop, 'Mozilla/5.0 (X11; Linux x86_64)')).toMatch(/#linux$/);
  expect(downloadFor(desktop, 'Mozilla/5.0 (Windows NT 10.0)')).toMatch(/#windows$/);
});

describe('the Android app', () => {
  beforeEach(() => {
    on.native = true;
  });

  it("takes Play's update where Play installed it", async () => {
    Object.assign(play, { answer: 'offered', offer: true });
    await updateNow();
    expect(playRun).toHaveBeenCalledTimes(1);
    expect(checkAppUpdate).not.toHaveBeenCalled();
  });

  it("leaves it to Play's screen once that is up", async () => {
    play.answer = 'started';
    await updateNow();
    expect(checkAppUpdate).not.toHaveBeenCalled();
    expect(openSite).not.toHaveBeenCalled();
  });

  it('else asks its releases now (the APK outside Play) and takes what it found', async () => {
    release.found = true;
    await updateNow();
    expect(checkAppUpdate).toHaveBeenCalledWith('900', true);
    expect(releaseRun).toHaveBeenCalledTimes(1);
  });

  it.each(['none', 'failed'])(
    "never asks the releases from a Play install (Play said '%s'): the download instead",
    async (answer) => {
      Object.assign(play, { answer });
      release.found = true;
      await updateNow();
      expect(checkAppUpdate).not.toHaveBeenCalled();
      expect(releaseRun).not.toHaveBeenCalled();
      expect(openSite).toHaveBeenCalledWith('https://ensydo.com/download/#android');
      expect(reloadPage).not.toHaveBeenCalled();
    },
  );

  it('opens the download when nothing newer could be found here', async () => {
    await updateNow();
    expect(checkAppUpdate).toHaveBeenCalledTimes(1);
    expect(openSite).toHaveBeenCalledWith('https://ensydo.com/download/#android');
  });
});
