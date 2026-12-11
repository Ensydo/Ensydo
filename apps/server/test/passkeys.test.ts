import type { PasskeyInfo, PasskeyLoginResponse } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/auth';
import { apkOrigin } from '../src/config';
import { createApp } from '../src/app';
import { Challenges } from '../src/passkeys';
import { TestAuthenticator } from './authenticator';
import { TEST_APP_URL, testConfig } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();

const slot = { nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVydGV4dA==' };

/** Signs a new user in through the mock IdP and registers a passkey for them. */
async function withPasskey(name: string, key: typeof slot | null = slot) {
  const user = new Client(app);
  await user.login(name);
  const auth = new TestAuthenticator(TEST_APP_URL);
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

    const device = new Client(app);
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
    const phone = new Client(app);
    const appRes = await signIn(phone, auth, true);
    expect(((await appRes.json()) as PasskeyLoginResponse).token).toBeTruthy();
    expect(phone.jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it('refuses unknown passkeys, replayed challenges and other origins', async () => {
    const { auth } = await withPasskey(`pk-b-${Date.now()}`);
    const stranger = new TestAuthenticator(TEST_APP_URL);
    expect((await signIn(new Client(app), stranger)).status).toBe(401);

    const c = new Client(app);
    const { flow, options } = (await (
      await c.json('/api/auth/passkey/options', 'POST', {})
    ).json()) as { flow: string; options: { challenge: string } };
    const credential = auth.signIn(options);
    expect((await c.json('/api/auth/passkey', 'POST', { flow, credential })).status).toBe(200);
    expect((await c.json('/api/auth/passkey', 'POST', { flow, credential })).status).toBe(400);

    const phishing = new TestAuthenticator('https://evil.test', new URL(TEST_APP_URL).hostname);
    const other = new Client(app);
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
    const other = new Client(app);
    await other.login(`pk-c-other-${Date.now()}`);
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
    expect((await signIn(new Client(app), auth)).status).toBe(401);
  });

  it('only finishes a registration for the user who started it', async () => {
    const a = new Client(app);
    await a.login(`pk-d-${Date.now()}`);
    const b = new Client(app);
    await b.login(`pk-d2-${Date.now()}`);
    const { flow, options } = (await (
      await a.json('/api/passkeys/options', 'POST', {})
    ).json()) as {
      flow: string;
      options: { challenge: string };
    };
    const auth = new TestAuthenticator(TEST_APP_URL);
    const res = await b.json('/api/passkeys', 'POST', { flow, credential: auth.register(options) });
    expect(res.status).toBe(400);
    expect((await new Client(app).json('/api/passkeys/options', 'POST', {})).status).toBe(401);
  });
});

describe('Challenges', () => {
  it('hands out each challenge once, to the right user, until it expires', async () => {
    const c = new Challenges(sql, 1000);
    const [u1] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer) values ('test') returning id`;
    const a = await c.start('ch-a', u1!.id);
    expect(await c.take(a, null)).toBeUndefined();
    const b = await c.start('ch-b', null);
    // Another server instance finishes it.
    expect(await new Challenges(sql).take(b, null)).toBe('ch-b');
    expect(await c.take(b, null)).toBeUndefined();
    const old = await c.start('old', null);
    await sql`update handshakes set expires_at = now() - interval '1 second' where id = ${old}`;
    expect(await c.take(old, null)).toBeUndefined();
  });
});

describe('the Android app', () => {
  // A fixed certificate (an earlier release key), so its hash below stays known.
  const fingerprint =
    '58:A7:B1:D8:96:65:4A:1C:66:7A:6C:CE:BA:3E:83:7C:08:68:3C:69:27:6E:0B:7D:95:F0:D8:1F:FD:2F:DA:8E';
  const withApp = createApp({
    config: { ...testConfig, androidCertFingerprints: [fingerprint] },
    sql,
  });

  it('is named in the asset links, and its origin is the certificate hash', async () => {
    const res = await withApp.request('/api/assetlinks.json');
    expect(await res.json()).toEqual([
      {
        relation: [
          'delegate_permission/common.get_login_creds',
          'delegate_permission/common.handle_all_urls',
        ],
        target: {
          namespace: 'android_app',
          package_name: 'com.ensydo.app',
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
    expect(apkOrigin(fingerprint)).toBe(
      'android:apk-key-hash:WKex2JZlShxmemzOuj6DfAhoPGknbgt9lfDYH_0v2o4',
    );
  });

  it('signs in with a passkey through Credential Manager (its own origin)', async () => {
    const user = new Client(withApp);
    await user.login(`pk-app-${Date.now()}`);
    const web = new TestAuthenticator(TEST_APP_URL);
    const { flow, options } = (await (
      await user.json('/api/passkeys/options', 'POST', {})
    ).json()) as { flow: string; options: { challenge: string } };
    expect(
      (await user.json('/api/passkeys', 'POST', { flow, credential: web.register(options) }))
        .status,
    ).toBe(201);
    // Same passkey (synced), used from the app: the client data names the APK, not the site.
    const fromApp = Object.assign(Object.create(Object.getPrototypeOf(web)), web, {
      origin: apkOrigin(fingerprint),
    }) as TestAuthenticator;
    const phone = new Client(withApp);
    const o = (await (await phone.json('/api/auth/passkey/options', 'POST', {})).json()) as {
      flow: string;
      options: { challenge: string };
    };
    const res = await phone.json('/api/auth/passkey', 'POST', {
      flow: o.flow,
      credential: fromApp.signIn(o.options),
      app: true,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as PasskeyLoginResponse).token).toBeTruthy();
    // The test app has no Android certificate: there the same answer is refused.
    const strict = new Client(app);
    const o2 = (await (await strict.json('/api/auth/passkey/options', 'POST', {})).json()) as {
      flow: string;
      options: { challenge: string };
    };
    const refused = await strict.json('/api/auth/passkey', 'POST', {
      flow: o2.flow,
      credential: fromApp.signIn(o2.options),
    });
    expect(refused.status).toBe(401);
  });
});
