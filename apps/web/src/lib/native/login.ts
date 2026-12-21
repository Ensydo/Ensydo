import {
  appLoginSecret,
  deriveIdentity,
  fromBase64,
  newDeviceLinkKey,
  openFromDevice,
  toBase64,
  type DeviceLinkState,
} from '@ensydo/kernel';
import { desktop } from './desktop';
import { openExternal } from './external';
import { apiFetch, isDesktop, isExtension, serverUrl, setServerUrl } from './platform';
import { saveToken } from './vault';

/** The login redirect into the app (APP_CALLBACK in the server's routes/auth.rs). */
const CALLBACK = 'com.ensydo.app://auth';
/**
 * The desktop app's: 127.0.0.1 at the port it listens on for this login (the server's
 * desktopCallback, apps/desktop/src/loopback.ts). Not a scheme of its own: any program can claim
 * one.
 */
const LOOPBACK_CALLBACK = /^http:\/\/127\.0\.0\.1:\d{4,5}\/auth\?/;
/**
 * The same as a verified App Link, on servers whose host the app verifies (APP_LINK_CALLBACK in
 * crates/ensydo-server/src/routes/auth.rs, AndroidManifest.xml). The server picks which one.
 */
const LINK_CALLBACK = '/api/auth/app-callback';
/** Where the extension's login ends, on the server (APP_DONE in its routes/auth.rs). */
const EXTENSION_DONE = '/api/auth/app-done';
/** The login in progress: `{ verifier, state }` (JSON). */
const PENDING_KEY = 'ensydo:login-pending';

/**
 * `key`: signing in from the browser (startHandoff), the device link key the browser seals the
 * master key to (the secret one base64). Kept only until the redirect comes back.
 */
type Pending = { verifier: string; state: string; key?: { publicKey: string; secretKey: string } };

function pending(): Pending | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as Pending | null;
    return typeof p?.verifier === 'string' && typeof p.state === 'string' ? p : null;
  } catch {
    return null;
  }
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

/**
 * The desktop app: the port its login comes back to (it listens there until a request carries
 * this login's state).
 */
async function loginPort(state: string): Promise<number> {
  const port = await desktop?.loginPort(state);
  if (!port) throw new Error('The app could not wait for the sign-in');
  return port;
}

/** Where the browser asks to sign the app in (lib/app-handoff.ts). */
export const HANDOFF_PATH = '/app-signin';

/**
 * Signs in with the browser's session (docs/architecture.md, "The app from the browser"): opens
 * the system browser at the server's /app-signin page with the hash of this login's secret and a
 * fresh device link key, in the fragment, so neither reaches the server. Signed in there, one
 * tap sends the browser back here with a code for a session of its own and a device link with
 * the master key sealed to that key: signed in and unlocked, without typing anything. Signed out
 * there, it signs in first (passkeys work in the browser).
 */
export async function startHandoff(server: string) {
  setServerUrl(server);
  const [{ verifier, challenge }, key] = await Promise.all([appLoginSecret(), newDeviceLinkKey()]);
  const state = randomState();
  const pend: Pending = {
    verifier,
    state,
    key: { publicKey: key.publicKey, secretKey: await toBase64(key.secretKey) },
  };
  localStorage.setItem(PENDING_KEY, JSON.stringify(pend));
  const hash = new URLSearchParams({ c: challenge, s: state, k: key.publicKey });
  // The desktop app's redirect is its loopback port (app-handoff.ts); the extension's the
  // server's page it watches in the tab it opens.
  if (isDesktop) {
    hash.set('t', 'desktop');
    hash.set('p', String(await loginPort(state)));
  }
  if (isExtension) hash.set('t', 'extension');
  const url = `${serverUrl()}${HANDOFF_PATH}#${hash}`;
  if (isExtension) return watchLoginTab(url);
  await openExternal(url);
}

/** The master key the browser handed over with the last login (startHandoff), taken once. */
let handed: Uint8Array | null = null;
export function takeHandedKey(): Uint8Array | null {
  const key = handed;
  handed = null;
  return key;
}

/**
 * The master key from the browser's device link, once the app has its token; null when it isn't
 * there (the browser was locked, offline) or isn't this account's: the app asks to unlock then.
 */
async function fetchHandedKey(id: string, key: NonNullable<Pending['key']>) {
  try {
    const res = await apiFetch(`/api/links/${encodeURIComponent(id)}`);
    if (!res.ok) return null;
    const state = (await res.json()) as DeviceLinkState;
    if (!state.sealed) return null;
    const pair = { publicKey: key.publicKey, secretKey: await fromBase64(key.secretKey) };
    const masterKey = await openFromDevice(state.sealed, id, pair);
    // The sharing key derived from it must be the account's: else it isn't this account's key.
    if (state.identity && (await deriveIdentity(masterKey)).publicKey !== state.identity)
      return null;
    return masterKey;
  } catch {
    return null;
  }
}

export function isLoginRedirect(url: string) {
  if (url.startsWith(CALLBACK) || LOOPBACK_CALLBACK.test(url)) return true;
  try {
    const { protocol, pathname } = new URL(url);
    return protocol === 'https:' && pathname === LINK_CALLBACK;
  } catch {
    return false;
  }
}

/**
 * The extension logs in in a tab of its own (passkeys work there, the site's cookies too) and
 * watches it until the server's page with the code comes up (APP_DONE), then closes it and comes
 * back here. The same for signing in with the browser's session (startHandoff): the tab is the
 * server's /app-signin. Only the code, the state and the device link's ID are in that URL, which
 * other extensions with the `tabs` permission could read: the code is useless without this
 * login's secret, and the master key is fetched sealed to a key only this extension holds.
 */
async function watchLoginTab(url: string) {
  const here = await chrome.tabs.getCurrent();
  const tab = await chrome.tabs.create({ url });
  const done = `${serverUrl()}${EXTENSION_DONE}`;
  const [{ app }, { loginRedirect }] = await Promise.all([
    import('../app.svelte'),
    import('./redirect'),
  ]);
  const watch = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
    if (id !== tab.id || !change.url?.startsWith(done)) return;
    chrome.tabs.onUpdated.removeListener(watch);
    chrome.tabs.onRemoved.removeListener(closed);
    void chrome.tabs.remove(id).catch(() => {});
    if (here?.id !== undefined) void chrome.tabs.update(here.id, { active: true });
    // Signed in, with the master key when the browser handed it over: no unlock then.
    void loginRedirect(app, change.url);
  };
  // Closed before it was done: stop watching.
  const closed = (id: number) => {
    if (id !== tab.id) return;
    chrome.tabs.onUpdated.removeListener(watch);
    chrome.tabs.onRemoved.removeListener(closed);
  };
  chrome.tabs.onUpdated.addListener(watch);
  chrome.tabs.onRemoved.addListener(closed);
}

/**
 * Finishes a login from the redirect URL. Returns the login error (as on the web), null when
 * logged in, or undefined for a redirect that isn't this app's login in progress (ignored).
 */
export async function finishLogin(url: string): Promise<string | null | undefined> {
  const params = new URL(url).searchParams;
  const login = pending();
  if (!login || params.get('state') !== login.state) return undefined;
  localStorage.removeItem(PENDING_KEY);
  if (!isExtension && !isDesktop) {
    const { Browser } = await import('@capacitor/browser');
    void Browser.close().catch(() => {});
  }
  const code = params.get('code');
  if (!code) return params.get('login_error') ?? 'failed';
  const { verifier } = login;
  let res: Response;
  try {
    res = await apiFetch('/api/auth/app-token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, verifier }),
    });
  } catch {
    return 'unreachable';
  }
  if (!res.ok) return 'expired';
  await saveToken(((await res.json()) as { token: string }).token);
  const link = params.get('link');
  if (link && login.key) handed = await fetchHandedKey(link, login.key);
  return null;
}
