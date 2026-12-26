import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import {
  OLD_PASSKEY_PRF_INPUT,
  oldSlot,
  PASSKEY_PRF_INPUT,
  WrongPasskeyError,
  toBase64,
  unwrapWithPasskey,
  wrapWithPasskey,
  type PasskeyInfo,
  type PasskeyLoginResponse,
  type PasskeyOptions,
} from '@ensydo/kernel';
import { randomBytes } from '@ensydo/kernel/host';
import { call, createClient, NetworkError } from '@ensydo/client';
import { registerPlugin } from '@capacitor/core';
import { apiFetch, isBackground, isBundled, isNative, serverUrl } from './native/platform';

/**
 * Passkeys for the server's domain (WebAuthn in the browser, Credential Manager in the Android
 * app; docs/architecture.md "Passkeys"): sign in, and with the PRF extension also unlock. The PRF output stays on the device: it's taken out of
 * every answer before that goes to the server.
 */

const client = createClient('/', (input, init) =>
  apiFetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) }),
);

/**
 * The Android app's passkeys: Credential Manager (PasskeyPlugin.kt), as WebViews have no
 * WebAuthn. Requests and answers are WebAuthn's JSON, as strings. Rejections carry a `code`:
 * cancelled, none (no passkey or provider here), exists, failed.
 */
interface PasskeyPlugin {
  create(o: { request: string }): Promise<{ response: string }>;
  get(o: { request: string; immediate?: boolean }): Promise<{ response: string }>;
}
const plugin = isNative && !isBackground ? registerPlugin<PasskeyPlugin>('Passkey') : null;

/** The host passkeys belong to: the server's (the app runs at https://localhost). */
export const passkeyHost = (): string =>
  plugin ? new URL(serverUrl() || 'https://invalid').hostname : location.hostname;

/**
 * Passkeys work here: the Android app, or a browser with WebAuthn in a secure context on a host
 * name (an IP address can't be an RP ID). Not the browser extension.
 */
export const passkeysAvailable = (): boolean =>
  !!plugin ||
  (!isBundled &&
    isSecureContext &&
    !/^[\d.]+$|^\[/.test(location.hostname) &&
    browserSupportsWebAuthn());

/**
 * Passkeys can be offered without a tap when the login screen opens: in the browser in the
 * email field's autofill (conditional mediation, waits for a pick); in the app as Credential
 * Manager's sheet, but only if this phone has one (else nothing shows).
 */
export const passkeyAutofill = (): Promise<boolean> =>
  plugin
    ? Promise.resolve(true)
    : passkeysAvailable()
      ? browserSupportsWebAuthnAutofill()
      : Promise.resolve(false);

/**
 * The browser can ask for a passkey only if this device has one, showing nothing otherwise
 * (WebAuthn `mediation: 'immediate'`): the login screen opens the passkey sheet by itself then.
 * The app always can (Credential Manager's preferImmediatelyAvailableCredentials).
 */
export async function passkeyImmediate(): Promise<boolean> {
  if (plugin) return true;
  if (!passkeysAvailable()) return false;
  const pkc = PublicKeyCredential as unknown as {
    getClientCapabilities?: () => Promise<Record<string, boolean>>;
    parseRequestOptionsFromJSON?: unknown;
  };
  if (!pkc.getClientCapabilities || typeof pkc.parseRequestOptionsFromJSON !== 'function')
    return false;
  const caps = await pkc.getClientCapabilities().catch(() => ({}) as Record<string, boolean>);
  return !!caps.immediateGet;
}

/**
 * How a sign-in asks: `modal` the browser's dialog (after a tap), `autofill` the email field's
 * suggestions (waits for a pick), `immediate` the sheet if this device has a passkey, else
 * PasskeyCancelled at once.
 */
export type PasskeyMode = 'modal' | 'autofill' | 'immediate';

/** The user closed the browser's passkey dialog, or another request replaced this one. */
export class PasskeyCancelled extends Error {
  constructor() {
    super('Passkey request cancelled');
    this.name = 'PasskeyCancelled';
  }
}

/** Why a passkey didn't work, for the message the user sees. */
export type PasskeyError =
  | 'unknown_passkey'
  | 'exists'
  | 'none'
  | 'too_many_attempts'
  | 'unreachable'
  | 'password_required'
  | 'failed';

export class PasskeyFailed extends Error {
  constructor(readonly code: PasskeyError) {
    super(`Passkey: ${code}`);
    this.name = 'PasskeyFailed';
  }
}

const prfExtension = { prf: { eval: { first: PASSKEY_PRF_INPUT } } };
/**
 * A sign-in or unlock asks for todo's input too (`second`): a slot sealed with the old input opens
 * with its output, and is sealed again for `first`'s (openWithPasskey).
 */
const prfBoth = { prf: { eval: { first: PASSKEY_PRF_INPUT, second: OLD_PASSKEY_PRF_INPUT } } };
const prfBothJson = async () => ({
  eval: {
    first: await base64url(PASSKEY_PRF_INPUT),
    second: await base64url(OLD_PASSKEY_PRF_INPUT),
  },
});

const base64url = async (bytes: Uint8Array) =>
  (await toBase64(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/**
 * Whether `rpId`'s passkeys are for the server at `host`: its own domain or one above it, the
 * rule for a page's.
 */
const isDomainOf = (rpId: unknown, host: string): boolean =>
  typeof rpId === 'string' && !!rpId && (host === rpId || host.endsWith(`.${rpId}`));

/** For the app's plugin: options for another domain than the server's fail. */
function ownDomain(rpId: unknown) {
  if (!isDomainOf(rpId, passkeyHost())) throw new PasskeyFailed('failed');
}

/** Options for the app's plugin: JSON, with the PRF input as base64url like the rest. */
const nativeRequest = async (options: { extensions?: object }, both = false) =>
  JSON.stringify({
    ...options,
    extensions: {
      ...options.extensions,
      prf: both ? await prfBothJson() : { eval: { first: await base64url(PASSKEY_PRF_INPUT) } },
    },
  });

/** Runs the plugin; its error codes become ours. */
async function native(run: () => Promise<{ response: string }>): Promise<unknown> {
  try {
    return JSON.parse((await run()).response) as unknown;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'cancelled') throw new PasskeyCancelled();
    if (code === 'none') throw new PasskeyFailed('none');
    if (code === 'exists') throw new PasskeyFailed('exists');
    throw err;
  }
}

/** navigator.credentials.create(), in the browser or through the app's Credential Manager. */
async function createCredential(
  options: PublicKeyCredentialCreationOptionsJSON,
): Promise<RegistrationResponseJSON> {
  if (plugin) {
    ownDomain(options.rp.id);
    const request = await nativeRequest(options);
    return (await native(() => plugin.create({ request }))) as RegistrationResponseJSON;
  }
  return ceremony(() =>
    startRegistration({
      optionsJSON: { ...options, extensions: { ...options.extensions, ...prfExtension } },
    }),
  );
}

/**
 * navigator.credentials.get() (PasskeyMode). In the app, `autofill` and `immediate` both mean
 * only a passkey on this phone (no sheet otherwise: it fails as cancelled).
 */
async function getCredential(
  options: PublicKeyCredentialRequestOptionsJSON,
  mode: PasskeyMode = 'modal',
): Promise<AuthenticationResponseJSON> {
  const auto = mode !== 'modal';
  if (plugin) {
    ownDomain(options.rpId);
    const request = await nativeRequest(options, true);
    try {
      return (await native(() =>
        plugin.get({ request, immediate: auto }),
      )) as AuthenticationResponseJSON;
    } catch (err) {
      if (auto && err instanceof PasskeyFailed && err.code === 'none') throw new PasskeyCancelled();
      throw err;
    }
  }
  if (mode === 'immediate') return immediateGet(options);
  return ceremony(() =>
    startAuthentication({
      optionsJSON: { ...options, extensions: { ...options.extensions, ...prfBoth } },
      useBrowserAutofill: auto,
    }),
  );
}

/**
 * `mediation: 'immediate'`, which @simplewebauthn/browser doesn't do: the browser's own JSON
 * helpers instead (passkeyImmediate checked they're there). No passkey here: PasskeyCancelled.
 */
async function immediateGet(
  options: PublicKeyCredentialRequestOptionsJSON,
): Promise<AuthenticationResponseJSON> {
  const pkc = PublicKeyCredential as unknown as {
    parseRequestOptionsFromJSON(o: unknown): PublicKeyCredentialRequestOptions;
  };
  const publicKey = pkc.parseRequestOptionsFromJSON({
    ...options,
    extensions: { ...options.extensions, prf: await prfBothJson() },
  });
  const credential = await ceremony(() =>
    navigator.credentials.get({
      publicKey,
      mediation: 'immediate' as CredentialMediationRequirement,
      signal: WebAuthnAbortService.createNewAbortSignal(),
    }),
  );
  if (!credential) throw new PasskeyCancelled();
  return (credential as PublicKeyCredential).toJSON() as AuthenticationResponseJSON;
}

/** The PRF output of an answer, and the answer as the server may see it (without it). */
function splitPrf<T extends RegistrationResponseJSON | AuthenticationResponseJSON>(
  credential: T,
): { credential: T; prf: Uint8Array | null; prfOld: Uint8Array | null; prfEnabled: boolean } {
  const ext = (credential.clientExtensionResults ?? {}) as {
    prf?: {
      enabled?: boolean;
      results?: { first?: BufferSource | string; second?: BufferSource | string };
    };
  };
  // The browser gives bytes; Credential Manager's JSON base64url.
  const bytes = (out: BufferSource | string | undefined) =>
    !out
      ? null
      : typeof out === 'string'
        ? fromBase64url(out)
        : new Uint8Array(ArrayBuffer.isView(out) ? out.buffer.slice(0) : out.slice(0));
  const prf = bytes(ext.prf?.results?.first);
  return {
    credential: { ...credential, clientExtensionResults: {} },
    prf,
    prfOld: bytes(ext.prf?.results?.second),
    prfEnabled: !!prf || !!ext.prf?.enabled,
  };
}

/** Runs a WebAuthn request; a cancelled dialog becomes PasskeyCancelled. */
async function ceremony<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const { name, code } = err as Error & { code?: string };
    if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') throw new PasskeyFailed('exists');
    if (name === 'NotAllowedError' || name === 'AbortError' || code === 'ERROR_CEREMONY_ABORTED') {
      throw new PasskeyCancelled();
    }
    throw err;
  }
}

async function failure(res: Response): Promise<PasskeyFailed> {
  if (res.status === 429) return new PasskeyFailed('too_many_attempts');
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  const known = body.error === 'unknown_passkey' || body.error === 'password_required';
  return new PasskeyFailed(known ? (body.error as PasskeyError) : 'failed');
}

/**
 * Runs an API request. `signIn`: a 401 is the passkey's (unknown, invalid), not an expired
 * session, so it's handed back for failure() to read instead of becoming UnauthorizedError.
 */
async function request(run: () => Promise<Response>, signIn = false): Promise<Response> {
  let res: Response;
  try {
    res = await run();
  } catch {
    throw new PasskeyFailed('unreachable');
  }
  if (signIn && res.status === 401) return res;
  try {
    return await call(Promise.resolve(res));
  } catch (err) {
    if (err instanceof NetworkError) throw new PasskeyFailed('unreachable');
    throw err;
  }
}

/**
 * Proves who the user is with one of their own passkeys, before a sign-in change (reauth.ts).
 * Throws PasskeyCancelled, or PasskeyFailed ('none' when the account has no passkey).
 */
export async function reauthWithPasskey(): Promise<void> {
  const res = await request(() => client.api.session.reauth.passkey.options.$post());
  if (res.status === 400) throw new PasskeyFailed('none');
  if (!res.ok) throw await failure(res);
  const { flow, options } =
    (await res.json()) as PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>;
  const { credential } = splitPrf(await getCredential(options));
  const done = await request(
    () => client.api.session.reauth.passkey.$post({ json: { flow, credential } as never }),
    true,
  );
  if (!done.ok) throw await failure(done);
}

/** A passkey was added, signed in or unlocked on this device (the passkey offer is done here) */
const HERE = 'ensydo:passkey-here';

export function passkeyHere(): boolean {
  try {
    return !!localStorage.getItem(HERE);
  } catch {
    return false;
  }
}

function markPasskeyHere() {
  try {
    localStorage.setItem(HERE, '1');
  } catch {
    // No storage: the offer may come again.
  }
}

/** The PRF output of a sign-in or unlock, for Account to open the passkey's slot with. */
export interface PasskeyUnlock {
  passkey: PasskeyInfo;
  prf: Uint8Array | null;
  /** For todo's input (a slot sealed with it) */
  prfOld?: Uint8Array | null;
}

/**
 * Opens the passkey's slot with a sign-in's or unlock's PRF output; one sealed with todo's labels
 * is sealed again with Ensydo's and saved (best effort: the next use tries again). Throws
 * WrongPasskeyError.
 */
export async function openWithPasskey(unlock: PasskeyUnlock): Promise<Uint8Array> {
  const { passkey, prf, prfOld } = unlock;
  if (!passkey.key || !prf) throw new WrongPasskeyError();
  const masterKey = await unwrapWithPasskey(passkey.key, prf, passkey.id, prfOld);
  if (oldSlot(passkey.key)) {
    try {
      const key = await wrapWithPasskey(masterKey, prf, passkey.id);
      // Checked before it replaces the old one.
      await unwrapWithPasskey(key, prf, passkey.id);
      const put = await request(() =>
        client.api.passkeys[':id'].key.$put({ param: { id: passkey.id }, json: { key } }),
      );
      if (put.ok) passkey.key = key;
    } catch (err) {
      console.warn('sealing a passkey slot with the new labels failed:', (err as Error).message);
    }
  }
  return masterKey;
}

/**
 * Signs in with a passkey, asked as `mode` says (an autofill request is cancelled when another
 * one starts, e.g. the button). Returns the session token (the app) and what unlocks.
 */
export async function signInWithPasskey(
  mode: PasskeyMode = 'modal',
): Promise<PasskeyUnlock & { token?: string }> {
  const { flow, answer } = await (async () => {
    try {
      const res = await request(() => client.api.auth.passkey.options.$post());
      if (!res.ok) throw await failure(res);
      const { flow, options } =
        (await res.json()) as PasskeyOptions<PublicKeyCredentialRequestOptionsJSON>;
      return { flow, answer: await getCredential(options, mode) };
    } catch (err) {
      if (mode === 'modal' || err instanceof PasskeyCancelled) throw err;
      // Asked without a tap: nobody started it, so a failure before a pick stays silent (e.g. a
      // browser that claims `immediate` but rejects it, or no autofill in this one).
      console.warn('passkey request without a tap:', err);
      throw new PasskeyCancelled();
    }
  })();
  const { credential, prf, prfOld } = splitPrf(answer);
  const done = await request(
    () =>
      client.api.auth.passkey.$post({
        json: { flow, credential, ...(isBundled ? { app: true } : {}) } as never,
      }),
    true,
  );
  if (!done.ok) {
    const failed = await failure(done);
    // Removed here (or its account is gone): ask the password manager to stop offering it.
    if (failed.code === 'unknown_passkey' && !plugin) {
      void sendSignal({
        signalName: 'unknownCredential',
        rpID: location.hostname,
        credentialID: credential.id,
      }).catch(() => {});
    }
    throw failed;
  }
  const body = (await done.json()) as PasskeyLoginResponse;
  markPasskeyHere();
  return { passkey: body.passkey, prf, prfOld, ...(body.token ? { token: body.token } : {}) };
}

/** Stops waiting for an autofill pick (the login screen goes away). */
export const cancelPasskeyRequest = () => {
  if (!plugin) WebAuthnAbortService.cancelCeremony();
};

export async function listPasskeys(): Promise<PasskeyInfo[]> {
  return (await call(client.api.passkeys.$get())).json() as Promise<PasskeyInfo[]>;
}

/**
 * Tells the browser which of the user's passkeys still exist, so password managers that listen
 * (Chrome's, for one) hide the ones removed here. Best effort; most browsers ignore it.
 */
export function signalPasskeys(userId: string, passkeys: PasskeyInfo[]) {
  if (!passkeysAvailable() || plugin) return;
  // The user handle the server registered: the user ID's 16 bytes, base64url.
  const bytes = new Uint8Array(
    userId
      .replace(/-/g, '')
      .match(/../g)!
      .map((h) => parseInt(h, 16)),
  );
  const userID = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  void sendSignal({
    signalName: 'allAcceptedCredentials',
    rpID: location.hostname,
    userID,
    allAcceptedCredentialIDs: passkeys.map((p) => p.id),
  }).catch(() => {});
}

/**
 * Registers a new passkey for the signed-in user. With a PRF-capable authenticator, it also
 * unlocks: the master key is wrapped with its PRF output (a second tap if the authenticator
 * only gives that output on sign-in). Returns the stored passkey.
 */
export async function addPasskey(masterKey: Uint8Array): Promise<PasskeyInfo> {
  const res = await request(() => client.api.passkeys.options.$post());
  if (!res.ok) throw await failure(res);
  const { flow, options } =
    (await res.json()) as PasskeyOptions<PublicKeyCredentialCreationOptionsJSON>;
  const { credential, prf, prfEnabled } = splitPrf(await createCredential(options));
  const key = prf ? await wrapWithPasskey(masterKey, prf, credential.id) : null;
  const saved = await request(() =>
    client.api.passkeys.$post({ json: { flow, credential, key } as never }),
  );
  if (!saved.ok) throw await failure(saved);
  const passkey = (await saved.json()) as PasskeyInfo;
  markPasskeyHere();
  if (key || !prfEnabled) return passkey;
  // PRF is there, but only answers on sign-in (e.g. Chrome with Google Password Manager).
  try {
    const out = await prfFor([passkey]);
    if (!out) return passkey;
    const slot = await wrapWithPasskey(masterKey, out.prf, passkey.id);
    const put = await request(() =>
      client.api.passkeys[':id'].key.$put({ param: { id: passkey.id }, json: { key: slot } }),
    );
    return put.ok ? { ...passkey, key: slot } : passkey;
  } catch (err) {
    // Signing in works already; unlocking can be added later from Settings.
    if (err instanceof PasskeyCancelled) return passkey;
    throw err;
  }
}

/**
 * Makes an existing passkey unlock (one tap): for passkeys registered where PRF didn't answer.
 * Returns the passkey with its slot, or null if this authenticator has no PRF.
 */
export async function enablePasskeyUnlock(
  masterKey: Uint8Array,
  passkey: PasskeyInfo,
): Promise<PasskeyInfo | null> {
  const out = await prfFor([passkey]);
  if (!out) return null;
  const slot = await wrapWithPasskey(masterKey, out.prf, passkey.id);
  const put = await request(() =>
    client.api.passkeys[':id'].key.$put({ param: { id: passkey.id }, json: { key: slot } }),
  );
  if (!put.ok) throw await failure(put);
  return { ...passkey, key: slot };
}

export async function removePasskey(id: string): Promise<void> {
  const res = await request(() => client.api.passkeys[':id'].$delete({ param: { id } }));
  if (!res.ok && res.status !== 404) throw await failure(res);
}

/**
 * Asks one of `passkeys` for its PRF output, without the server: no sign-in, so the challenge
 * is random and nobody checks the signature; only the PRF output matters (it opens a slot or
 * doesn't). Null if the passkey picked gave none.
 */
async function prfFor(
  passkeys: PasskeyInfo[],
): Promise<{ id: string; prf: Uint8Array; prfOld: Uint8Array | null } | null> {
  const answer = await getCredential({
    challenge: await base64url(randomBytes(32)),
    rpId: passkeyHost(),
    userVerification: 'required',
    timeout: 5 * 60_000,
    allowCredentials: passkeys.map((p) => ({
      id: p.id,
      type: 'public-key',
      transports: p.transports as AuthenticatorTransport[],
    })),
  });
  const { prf, prfOld } = splitPrf(answer);
  return prf ? { id: answer.id, prf, prfOld } : null;
}

/**
 * Unlocks with one of the signed-in user's passkeys that can: returns the master key, or null if
 * none of them can (or the one picked has no PRF). Throws PasskeyCancelled, WrongPasskeyError.
 */
export async function unlockWithPasskey(
  passkeys: PasskeyInfo[],
): Promise<{ masterKey: Uint8Array; passkey: PasskeyInfo } | null> {
  const unlocking = passkeys.filter((p) => p.key);
  if (!unlocking.length) return null;
  const out = await prfFor(unlocking);
  const passkey = out && unlocking.find((p) => p.id === out.id);
  if (!out || !passkey) return null;
  const masterKey = await openWithPasskey({ passkey, prf: out.prf, prfOld: out.prfOld });
  markPasskeyHere();
  void request(() => client.api.passkeys[':id'].used.$post({ param: { id: passkey.id } })).catch(
    () => {},
  );
  return { masterKey, passkey };
}
