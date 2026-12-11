import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The Android app: API calls go through apiFetch with the token from the Keystore. */
let held: string | null = 'token-a';
const apiFetch = vi.fn(async (path: string) =>
  Response.json(
    new URL(path, 'https://localhost').pathname.endsWith('/me') ? { id: 'u1' } : { key: 'k' },
  ),
);
vi.mock('./native/platform', () => ({ apiFetch, isBundled: true, token: () => held }));

const { askEarly, getMe, serverMissing } = await import('./api');
const { getLocale } = await import('./i18n');

const calls = (path: string) =>
  apiFetch.mock.calls.filter(([p]) => new URL(p, 'https://localhost').pathname === path).length;

describe('askEarly (the Android app)', () => {
  beforeEach(() => {
    apiFetch.mockClear();
    held = 'token-a';
    vi.spyOn(performance, 'now').mockReturnValue(500);
    vi.stubGlobal('location', new URL('https://localhost/'));
  });

  it("asks once: the start's own request takes the early answer", async () => {
    askEarly();
    expect(calls('/api/me')).toBe(1);
    expect(calls('/api/session/key')).toBe(1);
    expect(await getMe()).toEqual({ id: 'u1' });
    expect(calls('/api/me')).toBe(1);
    // Used once: the next one asks again.
    await getMe();
    expect(calls('/api/me')).toBe(2);
  });

  it("sends the app's language with /api/me, early or not (the server's email language)", async () => {
    askEarly();
    await getMe();
    vi.spyOn(performance, 'now').mockReturnValue(20_000);
    await getMe();
    const me = apiFetch.mock.calls.map(([p]) => p).filter((p) => p.includes('/api/me'));
    expect(me).toHaveLength(2);
    for (const p of me)
      expect(new URL(p, 'https://localhost').search).toBe(`?locale=${getLocale()}`);
  });

  it('asks again after a new login (another token)', async () => {
    askEarly();
    held = 'token-b';
    await getMe();
    expect(calls('/api/me')).toBe(2);
  });

  it('asks nothing without a token (logged out)', () => {
    held = null;
    askEarly();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('asks again when the early answer is too old', async () => {
    askEarly();
    vi.spyOn(performance, 'now').mockReturnValue(20_000);
    await getMe();
    expect(calls('/api/me')).toBe(2);
  });

  it('reads no Ensydo server (a static host answering /api/* with 404) as nobody logged in', async () => {
    // (No early answer left from the tests before: they are too old by now.)
    vi.spyOn(performance, 'now').mockReturnValue(1e9);
    apiFetch.mockImplementationOnce(async () =>
      Response.json({ error: 'not_found' }, { status: 404 }),
    );
    expect(await getMe()).toBeNull();
    // Boot then goes to the start screen even where someone had an account (nothing to log in to).
    expect(serverMissing()).toBe(true);
    expect(await getMe()).toEqual({ id: 'u1' });
    expect(serverMissing()).toBe(false);
  });
});
