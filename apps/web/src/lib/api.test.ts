import { afterEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn(async () => Response.json({ providers: [] }));
vi.mock('./native/platform', () => ({ apiFetch, isBundled: true }));

const { getAuthMethods, getMe, invitePending, knownAuthMethods } = await import('./api');

describe('getAuthMethods', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the signed-in server without an origin (in the app, /api is the app itself)', async () => {
    const plain = vi.fn();
    vi.stubGlobal('fetch', plain);
    expect(await getAuthMethods()).toEqual({ providers: [] });
    expect(apiFetch).toHaveBeenCalledWith('/api/auth/methods', expect.anything());
    expect(plain).not.toHaveBeenCalled();
  });

  it('asks the typed-in server on the login screen', async () => {
    const plain = vi.fn(async () => Response.json({ providers: [] }));
    vi.stubGlobal('fetch', plain);
    await getAuthMethods('https://ensydo.example');
    expect(plain).toHaveBeenCalledWith(
      'https://ensydo.example/api/auth/methods',
      expect.anything(),
    );
  });
});

describe('the answer kept a minute', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks once for screens one after the other, and knows the answer once it came', async () => {
    const server = 'https://kept.example';
    const plain = vi.fn(async () => Response.json({ password: true, signup: false }));
    vi.stubGlobal('fetch', plain);
    expect(knownAuthMethods(server)).toBeUndefined();
    const first = getAuthMethods(server);
    // (Asked, not answered yet: nothing known, so Log in waits for it as before.)
    expect(knownAuthMethods(server)).toBeUndefined();
    await first;
    expect(knownAuthMethods(server)).toEqual({ methods: { password: true, signup: false } });
    expect(await getAuthMethods(server)).toEqual({ password: true, signup: false });
    expect(plain).toHaveBeenCalledTimes(1);
  });

  it('asks again after a minute, and a failure is known only for a few seconds', async () => {
    vi.useFakeTimers();
    const server = 'https://down.example';
    const plain = vi.fn(async () => Response.json({}, { status: 503 }));
    vi.stubGlobal('fetch', plain);
    await expect(getAuthMethods(server)).rejects.toThrow('HTTP 503');
    expect(knownAuthMethods(server)).toEqual({ methods: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(knownAuthMethods(server)).toBeUndefined();
    plain.mockImplementation(async () => Response.json({ password: true }));
    await getAuthMethods(server);
    await vi.advanceTimersByTimeAsync(61_000);
    await getAuthMethods(server);
    expect(plain).toHaveBeenCalledTimes(3);
  });
});

describe('getMe', () => {
  it('has nobody logged in where /api answers 404 (a static host without a server), not an account', async () => {
    vi.stubGlobal('location', new URL('https://x.lab.example.com/'));
    apiFetch.mockResolvedValueOnce(Response.json({ error: 'not_found' }, { status: 404 }));
    expect(await getMe()).toBeNull();
    apiFetch.mockResolvedValueOnce(Response.json({ id: 'u1' }));
    expect(await getMe()).toEqual({ id: 'u1' });
    vi.unstubAllGlobals();
  });
});

// @feature:share.look-only
describe('inviting an address to look at a list', () => {
  const pending = [{ id: 'p1', email: 'Bea@Example.org' }];
  /** The calls made, with the server answering the invitation with `answer` */
  async function invited(answer: Response) {
    const calls: string[] = [];
    apiFetch.mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${new URL(String(input), 'https://x.example').pathname}`);
      if (method === 'POST') return answer;
      return Response.json(method === 'GET' ? { members: [], pending } : {});
    }) as typeof apiFetch);
    const sent = await invitePending('l1', 'bea@example.org', 'viewer').then(
      (r) => r,
      (err: Error) => err.name,
    );
    return { sent, calls };
  }
  afterEach(() => apiFetch.mockImplementation(async () => Response.json({ providers: [] })));

  it('holds when the server says so', async () => {
    const { sent, calls } = await invited(Response.json({ sent: 'email', role: 'viewer' }));
    expect(sent).toMatchObject({ role: 'viewer' });
    expect(calls).toEqual(['POST /api/spaces/l1/pending']);
  });

  it('is taken back when the server noted no role, or its answer can’t be read', async () => {
    for (const answer of [Response.json({ sent: 'email' }), new Response('<html>')]) {
      const { sent, calls } = await invited(answer);
      expect(sent).toBe('LookOnlyUnsupportedError');
      expect(calls).toEqual([
        'POST /api/spaces/l1/pending',
        'GET /api/spaces/l1/members',
        'DELETE /api/spaces/l1/pending/p1',
      ]);
    }
  });
});
