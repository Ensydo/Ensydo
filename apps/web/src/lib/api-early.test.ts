import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The answers app.html asked for before the app's code was there, by path (`__ensydoEarly`). */
const early: Record<string, Promise<Response>> = {};
vi.stubGlobal('__ensydoEarly', early);
const apiFetch = vi.fn(async (_path: string) => Response.json({ id: 'later' }));
vi.mock('./native/platform', () => ({ apiFetch, isBundled: false, token: () => null }));

const { getMe, serverMissing } = await import('./api');
const { getLocale } = await import('./i18n');

const ME = `/api/me?locale=${getLocale()}`;

describe("the page's early requests", () => {
  beforeEach(() => {
    apiFetch.mockClear();
    for (const path of Object.keys(early)) delete early[path];
    vi.spyOn(performance, 'now').mockReturnValue(500);
    vi.stubGlobal('location', new URL('https://ensydo.test/'));
  });

  it("asks once: the start's own request takes the early answer", async () => {
    early[ME] = Promise.resolve(Response.json({ id: 'early' }));
    expect(await getMe()).toEqual({ id: 'early' });
    expect(apiFetch).not.toHaveBeenCalled();
    // Used once: the next one asks again.
    expect(await getMe()).toEqual({ id: 'later' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("sends the app's language with /api/me (the server's email language)", async () => {
    await getMe();
    const url = new URL(apiFetch.mock.calls[0]![0], 'https://ensydo.test');
    expect(url.pathname + url.search).toBe(ME);
  });

  it('asks again when the early answer is too old', async () => {
    early[ME] = Promise.resolve(Response.json({ id: 'early' }));
    vi.spyOn(performance, 'now').mockReturnValue(20_000);
    expect(await getMe()).toEqual({ id: 'later' });
  });

  it('reads no Ensydo server (a static host answering /api/* with 404) as nobody logged in', async () => {
    apiFetch.mockImplementationOnce(async () =>
      Response.json({ error: 'not_found' }, { status: 404 }),
    );
    expect(await getMe()).toBeNull();
    // Boot then goes to the start screen even where someone had an account (nothing to log in to).
    expect(serverMissing()).toBe(true);
    expect(await getMe()).toEqual({ id: 'later' });
    expect(serverMissing()).toBe(false);
  });
});
