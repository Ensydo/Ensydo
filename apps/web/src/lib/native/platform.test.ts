import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWERS_MAX_MS, ANSWERS_MS, answers, appPlatform } from './platform';

describe('appPlatform', () => {
  it('names the desktop app apart from the web app (CZp8PIh8)', () => {
    const off = { native: false, desktop: false, extension: false };
    expect(appPlatform({ ...off, native: true })).toBe('android');
    expect(appPlatform({ ...off, desktop: true })).toBe('desktop');
    expect(appPlatform({ ...off, extension: true })).toBe('extension');
    expect(appPlatform(off)).toBe('web');
    expect(appPlatform()).toBe('web');
  });
});

describe('answers', () => {
  const page = 'https://app.example.test/l/abc';
  beforeEach(() => vi.stubGlobal('location', { href: page }));
  afterEach(() => vi.unstubAllGlobals());

  it('waits for the server to answer before a reload: refused and 502 wait, a 200 goes (rNnIhgCz)', async () => {
    const replies = [0, 502, 200];
    const asked: string[] = [];
    const slept: number[] = [];
    await answers(
      (url) => {
        asked.push(url);
        const status = replies.shift()!;
        return status ? Promise.resolve({ status }) : Promise.reject(new TypeError('refused'));
      },
      async (ms) => slept.push(ms),
    );
    expect(asked).toEqual([page, page, page]);
    expect(slept).toEqual([ANSWERS_MS[0], ANSWERS_MS[1]]);
  });

  it('goes at once on any answer below 500, a 404 or 401 too', async () => {
    let asked = 0;
    const slept: number[] = [];
    await answers(
      () => (asked++, Promise.resolve({ status: 404 })),
      async (ms) => slept.push(ms),
    );
    expect([asked, slept]).toEqual([1, []]);
  });

  it("takes a sign-in proxy's redirect and a 501 as answers (rNnIhgCz)", async () => {
    for (const reply of [{ status: 0, type: 'opaqueredirect' }, { status: 501 }]) {
      const slept: number[] = [];
      await answers(
        () => Promise.resolve(reply),
        async (ms) => slept.push(ms),
      );
      expect(slept).toEqual([]);
    }
  });

  it('reloads anyway once a server away for good has had ANSWERS_MAX_MS', async () => {
    const slept: number[] = [];
    await answers(
      () => Promise.resolve({ status: 503 }),
      async (ms) => slept.push(ms),
    );
    const total = slept.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(ANSWERS_MAX_MS);
    expect(total - slept.at(-1)!).toBeLessThan(ANSWERS_MAX_MS);
  });
});
