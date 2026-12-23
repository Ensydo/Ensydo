import { deriveIdentity, sealForDevice } from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened: string[] = [];
/** The desktop app (desktop.ts's bridge) instead of the Android app */
const mode = { desktop: false };
/** The states the desktop app was told to listen for (loopback.ts waits for its own). */
const portStates: string[] = [];
const routes = new Map<string, () => unknown>();
let server = '';

vi.mock('@capacitor/browser', () => ({
  Browser: {
    open: async ({ url }: { url: string }) => void opened.push(url),
    close: async () => {},
  },
}));
vi.mock('./vault', () => ({ saveToken: vi.fn(async () => {}) }));
vi.mock('./desktop', () => ({
  get desktop() {
    return mode.desktop
      ? {
          openExternal: async (url: string) => void opened.push(`desktop:${url}`),
          loginPort: async (state: string) => {
            portStates.push(state);
            return 51234;
          },
        }
      : null;
  },
}));
vi.mock('./platform', () => ({
  isExtension: false,
  get isDesktop() {
    return mode.desktop;
  },
  serverUrl: () => server,
  setServerUrl: (s: string) => void (server = s),
  apiFetch: async (path: string) => {
    const answer = routes.get(path.replace(/\?.*$/, ''));
    return answer
      ? new Response(JSON.stringify(answer()), { status: 200 })
      : new Response('{}', { status: 404 });
  },
}));

const { finishLogin, isLoginRedirect, startHandoff, takeHandedKey } = await import('./login');

const LINK = 'L'.repeat(22);

describe("the app's sign-in with the browser's session", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    opened.length = 0;
    routes.clear();
    mode.desktop = false;
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Opens the browser the way the button does; what the page's fragment carries. */
  async function start() {
    await startHandoff('https://ensydo.test');
    const url = new URL(opened[0]!);
    expect(url.origin + url.pathname).toBe('https://ensydo.test/app-signin');
    // Nothing for the server in the query: all in the fragment.
    expect(url.search).toBe('');
    const q = new URLSearchParams(url.hash.slice(1));
    return { state: q.get('s')!, publicKey: q.get('k')! };
  }

  it('comes back signed in with the master key the browser sealed to it', async () => {
    const { state, publicKey } = await start();
    const masterKey = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await sealForDevice(masterKey, LINK, publicKey);
    const identity = (await deriveIdentity(masterKey)).publicKey;
    routes.set('/api/auth/app-token', () => ({ token: 't' }));
    routes.set(`/api/links/${LINK}`, () => ({ sealed, identity }));
    const back = `com.ensydo.app://auth?code=c&link=${LINK}&state=${state}`;
    expect(await finishLogin(back)).toBeNull();
    expect(takeHandedKey()).toEqual(masterKey);
    // Taken once.
    expect(takeHandedKey()).toBeNull();
  });

  it.each([
    ["a key that isn't the account's", true],
    ["a key it can't check", false],
  ])('signs in without %s: the app asks to unlock', async (_, named) => {
    const { state, publicKey } = await start();
    const masterKey = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await sealForDevice(masterKey, LINK, publicKey);
    const other = (await deriveIdentity(crypto.getRandomValues(new Uint8Array(32)))).publicKey;
    routes.set('/api/auth/app-token', () => ({ token: 't' }));
    routes.set(`/api/links/${LINK}`, () => (named ? { sealed, identity: other } : { sealed }));
    expect(
      await finishLogin(`com.ensydo.app://auth?code=c&link=${LINK}&state=${state}`),
    ).toBeNull();
    expect(takeHandedKey()).toBeNull();
  });

  it("ignores a redirect that isn't its own login", async () => {
    await start();
    expect(await finishLogin(`com.ensydo.app://auth?code=c&link=${LINK}&state=other`)).toBe(
      undefined,
    );
  });
});

describe("the desktop app's login", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    opened.length = 0;
    routes.clear();
    mode.desktop = true;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    mode.desktop = false;
  });

  it('asks the browser for its session and comes back to its port on 127.0.0.1', async () => {
    await startHandoff('https://ensydo.test');
    expect(opened).toHaveLength(1);
    const url = new URL(opened[0]!.replace(/^desktop:/, ''));
    expect(url.origin + url.pathname).toBe('https://ensydo.test/app-signin');
    const hash = new URLSearchParams(url.hash.slice(1));
    expect(hash.get('t')).toBe('desktop');
    expect(hash.get('p')).toBe('51234');
    const state = hash.get('s')!;
    expect(portStates.at(-1)).toBe(state);
    const back = `http://127.0.0.1:51234/auth?code=c&state=${state}`;
    expect(isLoginRedirect(back)).toBe(true);
    // Not a scheme any program can claim, nor another host.
    expect(isLoginRedirect(`ensydo://auth?code=c&state=${state}`)).toBe(false);
    expect(isLoginRedirect(`http://evil.test:51234/auth?code=c&state=${state}`)).toBe(false);
    expect(isLoginRedirect('http://127.0.0.1:51234/other?code=c')).toBe(false);
    routes.set('/api/auth/app-token', () => ({ token: 't' }));
    expect(await finishLogin(back)).toBeNull();
  });
});
