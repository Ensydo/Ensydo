/** Passkeys (black box): registering, signing in on the web and in the apps, the unlock slot. */
import type { PasskeyInfo, PasskeyLoginResponse } from '@ensydo/kernel/protocol';
import { describe, expect, it } from 'vitest';
import { TestAuthenticator } from '../authenticator';
import { BASE, Client, loggedIn, SESSION_COOKIE, waitForMail } from './client';

const slot = { nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVydGV4dA==' };

/** Signs a new user up and registers a passkey for them. */
async function withPasskey(name: string, key: typeof slot | null = slot) {
  const user = await loggedIn(name);
  const auth = new TestAuthenticator(BASE);
  const { flow, options } = (await (
    await user.json('/api/passkeys/options', 'POST', {})
  ).json()) as {
    flow: string;
    options: { challenge: string; user: { id: string } };
  };
  const res = await user.json('/api/passkeys', 'POST', {
    flow,
    credential: auth.register(options),
    key,
  });
  expect(res.status).toBe(201);
  return { user, auth, userHandle: options.user.id, info: (await res.json()) as PasskeyInfo };
}

async function signIn(client: Client, auth: TestAuthenticator, app?: boolean) {
  const { flow, options } = (await (
    await client.json('/api/auth/passkey/options', 'POST', {})
  ).json()) as { flow: string; options: { challenge: string } };
  return client.json('/api/auth/passkey', 'POST', {
    flow,
    credential: auth.signIn(options),
    ...(app ? { app } : {}),
  });
}

describe('passkeys', () => {
  it('registers a passkey, lists it, and signs in with it', async () => {
    const { user, auth, info } = await withPasskey(`pk-a-${Date.now()}`);
    expect(info).toMatchObject({ id: auth.id, key: slot, backedUp: true, lastUsedAt: null });
    const list = (await (await user.request('/api/passkeys')).json()) as PasskeyInfo[];
    expect(list.map((p) => p.id)).toEqual([auth.id]);
    // The owner hears of a new way in, so one that isn't theirs doesn't go unnoticed.
    await waitForMail(user.email, /passkey was added/i);
    // The browser is told which there are: the same one isn't added twice.
    const again = (await (await user.json('/api/passkeys/options', 'POST', {})).json()) as {
      options: { excludeCredentials: { id: string }[] };
    };
    expect(again.options.excludeCredentials.map((c) => c.id)).toEqual([auth.id]);

    const device = new Client();
    const res = await signIn(device, auth);
    expect(res.status).toBe(200);
    expect(device.jar.get(SESSION_COOKIE)).toBeTruthy();
    const body = (await res.json()) as PasskeyLoginResponse;
    expect(body.passkey).toMatchObject({ id: auth.id, key: slot });
    expect(body.passkey.lastUsedAt).toBeTruthy();
    const me = (await (await device.request('/api/me')).json()) as { id: string };
    const owner = (await (await user.request('/api/me')).json()) as { id: string };
    expect(me.id).toBe(owner.id);

    // The app gets the token instead of a cookie.
    const phone = new Client();
    const appRes = await signIn(phone, auth, true);
    expect(((await appRes.json()) as PasskeyLoginResponse).token).toBeTruthy();
    expect(phone.jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it('refuses unknown passkeys, replayed challenges and other origins', async () => {
    const { auth } = await withPasskey(`pk-b-${Date.now()}`);
    const stranger = new TestAuthenticator(BASE);
    expect((await signIn(new Client(), stranger)).status).toBe(401);

    const c = new Client();
    const { flow, options } = (await (
      await c.json('/api/auth/passkey/options', 'POST', {})
    ).json()) as { flow: string; options: { challenge: string } };
    const credential = auth.signIn(options);
    expect((await c.json('/api/auth/passkey', 'POST', { flow, credential })).status).toBe(200);
    expect((await c.json('/api/auth/passkey', 'POST', { flow, credential })).status).toBe(400);

    const phishing = new TestAuthenticator('https://evil.test', new URL(BASE).hostname);
    const other = new Client();
    const o = (await (await other.json('/api/auth/passkey/options', 'POST', {})).json()) as {
      flow: string;
      options: { challenge: string };
    };
    const bad = await other.json('/api/auth/passkey', 'POST', {
      flow: o.flow,
      credential: phishing.signIn(o.options),
    });
    expect(bad.status).toBe(401);
  });

  it('sets the unlock slot later, and only the owner can change or remove a passkey', async () => {
    const { user, auth, info } = await withPasskey(`pk-c-${Date.now()}`, null);
    expect(info.key).toBeNull();
    const other = await loggedIn(`pk-c-other-${Date.now()}`);
    expect((await other.json(`/api/passkeys/${auth.id}/key`, 'PUT', { key: slot })).status).toBe(
      404,
    );
    expect((await user.json(`/api/passkeys/${auth.id}/key`, 'PUT', { key: slot })).status).toBe(
      204,
    );
    expect((await user.json(`/api/passkeys/${auth.id}/used`, 'POST', {})).status).toBe(204);
    const [listed] = (await (await user.request('/api/passkeys')).json()) as PasskeyInfo[];
    expect(listed).toMatchObject({ key: slot });
    expect(listed!.lastUsedAt).toBeTruthy();

    expect((await other.request(`/api/passkeys/${auth.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );
    expect((await user.request(`/api/passkeys/${auth.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await signIn(new Client(), auth)).status).toBe(401);
  });

  it('only finishes a registration for the user who started it', async () => {
    const a = await loggedIn(`pk-d-${Date.now()}`);
    const b = await loggedIn(`pk-d2-${Date.now()}`);
    const { flow, options } = (await (
      await a.json('/api/passkeys/options', 'POST', {})
    ).json()) as {
      flow: string;
      options: { challenge: string };
    };
    const auth = new TestAuthenticator(BASE);
    const res = await b.json('/api/passkeys', 'POST', { flow, credential: auth.register(options) });
    expect(res.status).toBe(400);
    expect((await new Client().json('/api/passkeys/options', 'POST', {})).status).toBe(401);
  });
});

describe('re-authentication with a passkey', () => {
  it('confirms a session with the passkey of its own account only', async () => {
    const { user, auth } = await withPasskey(`pk-reauth-${Date.now()}`);
    const ask = async (c: Client) =>
      (await (await c.json('/api/session/reauth/passkey/options', 'POST', {})).json()) as {
        flow: string;
        options: { challenge: string };
      };
    const { flow, options } = await ask(user);
    const ok = await user.json('/api/session/reauth/passkey', 'POST', {
      flow,
      credential: auth.signIn(options),
    });
    expect(ok.status).toBe(204);
    // Without a passkey there's nothing to ask; another account's session can't use this one.
    const bare = await loggedIn(`pk-reauth-bare-${Date.now()}`);
    expect((await bare.json('/api/session/reauth/passkey/options', 'POST', {})).status).toBe(400);
    const { user: other } = await withPasskey(`pk-reauth-other-${Date.now()}`);
    const o = await ask(other);
    const refused = await other.json('/api/session/reauth/passkey', 'POST', {
      flow: o.flow,
      credential: auth.signIn(o.options),
    });
    expect(refused.status).toBe(401);
    expect(
      (await new Client().json('/api/session/reauth/passkey/options', 'POST', {})).status,
    ).toBe(401);
  });
});
