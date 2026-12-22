import { describe, expect, it, vi } from 'vitest';
import { firstStart, parsePlayReferrer, type FirstStartDeps } from './play-first-start';
import { playLink, PLAY_LISTING } from './play-invite';

const SERVER = 'https://app.ensydo.com';
const HANDLE = 'h'.repeat(43);

/** What Play hands the app: the `referrer` parameter of the link it was installed from, decoded */
const referrerOf = (link: string) => new URL(link).searchParams.get('referrer');

describe('Play links', () => {
  it('carry an invitation as its handle, and the app reads it back', () => {
    const link = playLink({ kind: 'invite', server: SERVER, handle: HANDLE });
    expect(link.startsWith(`${PLAY_LISTING}&referrer=`)).toBe(true);
    expect(parsePlayReferrer(referrerOf(link))).toEqual({
      kind: 'invite',
      server: SERVER,
      handle: HANDLE,
    });
  });

  it('say a signed-in browser sent the app, and nothing more', () => {
    const link = playLink({ kind: 'browser', server: `${SERVER}/` });
    expect(referrerOf(link)).toBe(`ensydo_from=web&server=${encodeURIComponent(SERVER + '/')}`);
    expect(parsePlayReferrer(referrerOf(link))).toEqual({ kind: 'browser', server: SERVER });
  });

  it('are the plain listing without one', () => {
    expect(playLink()).toBe('https://play.google.com/store/apps/details?id=com.ensydo.app');
    expect(playLink(null)).toBe(PLAY_LISTING);
  });

  it("ignore referrers that aren't ours", () => {
    for (const raw of [
      null,
      '',
      'utm_source=google-play&utm_medium=organic',
      `ensydo_invite=${HANDLE}`,
      `ensydo_invite=short&server=${SERVER}`,
      `ensydo_invite=${HANDLE}&server=javascript:alert(1)`,
      `ensydo_from=app&server=${SERVER}`,
      'ensydo_from=web&server=not a url',
      // Plain http only for this machine (BaHoIE74).
      `ensydo_invite=${HANDLE}&server=http://ensydo.example.org`,
      'ensydo_from=web&server=http://203.0.113.20:8080',
    ])
      expect(parsePlayReferrer(raw), String(raw)).toBeNull();
  });
});

describe("the app's first start", () => {
  const invite = playLink({ kind: 'invite', server: SERVER, handle: HANDLE });
  function deps(over: Partial<FirstStartDeps> = {}) {
    let kept: string | null = null;
    const d: FirstStartDeps = {
      ours: (server) => server === SERVER,
      referrer: () => Promise.resolve(referrerOf(invite)),
      claim: vi.fn(() => Promise.resolve('the-token')),
      claimed: { get: () => kept, set: (h) => (kept = h) },
      waitMs: 1000,
      late: vi.fn(),
      ...over,
    };
    return d;
  }

  it('turns an invitation handle into the invitation, once', async () => {
    const d = deps();
    expect(await firstStart(d)).toEqual({ join: 'the-token', server: SERVER });
    expect(d.claim).toHaveBeenCalledWith(SERVER, HANDLE);
    expect(await firstStart(d)).toBeNull();
    expect(d.claim).toHaveBeenCalledTimes(1);
  });

  it("only asks about another server than the app's, and calls nothing there (BaHoIE74)", async () => {
    const other = 'https://tasks.example.net';
    const d = deps({
      referrer: async () => referrerOf(playLink({ kind: 'invite', server: other, handle: HANDLE })),
    });
    const got = await firstStart(d);
    expect(got).toMatchObject({ ask: { kind: 'invite', server: other, handle: HANDLE } });
    expect(d.claim).not.toHaveBeenCalled();
    // No answer yet: asked again at the next start. Declined: not again.
    expect(await firstStart(d)).toMatchObject({ ask: { server: other } });
    if (got && 'ask' in got) got.declined();
    expect(await firstStart(d)).toBeNull();

    const b = deps({
      referrer: async () => referrerOf(playLink({ kind: 'browser', server: other })),
    });
    const login = await firstStart(b);
    expect(login).toMatchObject({ ask: { kind: 'browser', server: other } });
    if (login && 'ask' in login) login.declined();
    expect(await firstStart(b)).toBeNull();
  });

  it('starts normally when the handle is used or expired, and asks no more', async () => {
    const d = deps({ claim: vi.fn(() => Promise.resolve(null)) });
    expect(await firstStart(d)).toBeNull();
    expect(d.claimed.get()).toBe(HANDLE);
  });

  it('starts normally offline, and tries the handle again next time', async () => {
    const d = deps({ claim: vi.fn(() => Promise.reject(new Error('offline'))) });
    expect(await firstStart(d)).toBeNull();
    expect(d.claimed.get()).toBeNull();
  });

  it("doesn't keep the first screen waiting for a server or Play that doesn't answer", async () => {
    vi.useFakeTimers();
    try {
      const silent = () => new Promise<never>(() => {});
      const slowServer = firstStart(deps({ claim: silent }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await slowServer).toBeNull();
      const slowPlay = firstStart(deps({ referrer: silent }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await slowPlay).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('still opens an invitation the server gave after the first screen stopped waiting', async () => {
    vi.useFakeTimers();
    try {
      const d = deps({
        claim: vi.fn(() => new Promise<string>((r) => setTimeout(() => r('late-token'), 3000))),
      });
      const start = firstStart(d);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await start).toBeNull();
      expect(d.late).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2000);
      expect(d.late).toHaveBeenCalledWith({ join: 'late-token', server: SERVER });
      // Used up on the server: kept as claimed.
      expect(d.claimed.get()).toBe(HANDLE);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the browser for a signed-in browser, and nothing for other installs', async () => {
    const browser = playLink({ kind: 'browser', server: SERVER });
    expect(await firstStart(deps({ referrer: async () => referrerOf(browser) }))).toEqual({
      browser: SERVER,
    });
    const d = deps({ referrer: async () => 'utm_source=google-play&utm_medium=organic' });
    expect(await firstStart(d)).toBeNull();
    expect(d.claim).not.toHaveBeenCalled();
    expect(
      await firstStart(deps({ referrer: () => Promise.reject(new Error('no Play')) })),
    ).toBeNull();
  });
});
