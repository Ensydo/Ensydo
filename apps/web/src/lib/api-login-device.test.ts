import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the login requests sent; the server's params answer is 404 (an older server). */
const sent: Record<string, unknown>[] = [];
let answer: Record<string, unknown> = {};
const apiFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith('/api/auth/password/login')) {
    sent.push(JSON.parse(String(init?.body ?? (await (input as Request).text()))));
    return Response.json(answer);
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});
vi.mock('./native/platform', () => ({ apiFetch, isBundled: true, token: () => undefined }));
vi.mock('./kdf', () => ({
  loginKeysInWorker: async () => ({
    authKey: 'auth',
    wrapKey: new Uint8Array(32),
    kdf: { algorithm: 'argon2id' },
  }),
  newLoginKeysInWorker: async () => {
    throw new Error('not here');
  },
}));

const { forgetLoginDevice, passwordLogin } = await import('./api');

describe("the login's device token", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    sent.length = 0;
  });

  it('is kept per address and sent with its next login', async () => {
    answer = { device: 'token-a' };
    await passwordLogin('login', 'Ann@example.test', 'pw');
    expect(sent[0]).not.toHaveProperty('device');
    answer = {};
    await passwordLogin('login', 'ann@example.test', 'pw');
    expect(sent[1]).toMatchObject({ device: 'token-a' });
    await passwordLogin('login', 'bob@example.test', 'pw');
    expect(sent[2]).not.toHaveProperty('device');
    forgetLoginDevice('ann@example.test');
    await passwordLogin('login', 'ann@example.test', 'pw');
    expect(sent[3]).not.toHaveProperty('device');
  });

  it('keeps the five newest addresses', async () => {
    for (let i = 0; i < 6; i++) {
      answer = { device: `token-${i}` };
      await passwordLogin('login', `u${i}@example.test`, 'pw');
    }
    answer = {};
    sent.length = 0;
    for (let i = 0; i < 6; i++) await passwordLogin('login', `u${i}@example.test`, 'pw');
    expect(sent.map((b) => b.device)).toEqual([
      undefined,
      'token-1',
      'token-2',
      'token-3',
      'token-4',
      'token-5',
    ]);
  });
});
