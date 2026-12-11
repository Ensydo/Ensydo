import { DEFAULT_KDF, LOGIN_KDF } from '@ensydo/core';
import type { KdfParams, KeyBlob, LoginSlot } from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createPasswordReset, setPassword } from '../src/auth';
import { hashPassword, verifyPassword } from '../src/passwords';
import { Client, setupApp } from './helpers';
import { emailLookup } from '../src/data-key';

/*
 * Per-account login parameters (VlX9EYBc step 2, the user's 1A 2B 3A): the server hands them out
 * before login, stores what new passwords were derived with, and moves an account to stronger
 * ones in one request (hash and login slot together), keeping nothing of the old ones. The
 * server never sees the password: the "passwords" here stand for authKeys derived with the
 * parameters named in them.
 */

const { app, sql } = setupApp();

let n = 0;
const email = () => `kdf${++n}-${Date.now()}@example.test`;
const FALLBACK: KdfParams = { alg: 'argon2id13', opslimit: 6, memlimit: 128 * 1024 * 1024 };
const B64 = (c: string) => Buffer.from(c.repeat(24)).toString('base64');

const loginSlot = (tag: string, kdf?: KdfParams): LoginSlot => ({
  login: true,
  ...(kdf ? { kdf } : {}),
  nonce: B64(`n${tag}`),
  ciphertext: B64(`c${tag}`),
  labels: 2,
});
const blobWith = (passphrase: KeyBlob['passphrase']): KeyBlob => ({
  v: 2,
  passphrase,
  recovery: { nonce: B64('rn'), ciphertext: B64('rc'), labels: 2 },
});

const params = async (mail: string, ip = '203.0.113.200') =>
  new Client(app).request('/api/auth/password/params', {
    method: 'POST',
    body: JSON.stringify({ email: mail }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  });
const paramsOf = async (mail: string) => (await (await params(mail)).json()) as unknown;

const login = (mail: string, password: string, extra: object = {}) =>
  new Client(app).json('/api/auth/password/login', 'POST', { email: mail, password, ...extra });

/** An account as every app made them before the login parameters were stored: 64 MiB keys, a login slot without kdf. */
async function oldAccount() {
  const mail = email();
  const c = new Client(app);
  expect(
    (await c.json('/api/auth/password/signup', 'POST', { email: mail, password: 'authkey-64' }))
      .status,
  ).toBe(200);
  const blob = blobWith(loginSlot('64'));
  expect((await c.json('/api/keys', 'PUT', { blob, rev: 0 })).status).toBe(200);
  return { mail, c, blob };
}

const row = async (mail: string) => {
  const [r] = await sql<
    { id: string; password_hash: string; login_kdf: KdfParams | null; password_labels: number }[]
  >`select id, password_hash, login_kdf, password_labels from users where email_hmac = ${emailLookup(mail)}`;
  return r!;
};
const keysOf = async (c: Client) =>
  (await (await c.request('/api/keys')).json()) as { blob: KeyBlob; rev: number };

describe('login parameters before login', () => {
  it("says an account's parameters, and for an unknown email what a new account gets", async () => {
    const { mail } = await oldAccount();
    expect(await paramsOf(mail)).toEqual({ kdf: LOGIN_KDF, labels: 2 });
    expect(await paramsOf(mail.toUpperCase())).toEqual({ kdf: LOGIN_KDF, labels: 2 });
    expect(await paramsOf(email())).toEqual({ kdf: DEFAULT_KDF, labels: 2 });
    // A hash from before the rename (todo's labels): the client derives both.
    await sql`update users set password_labels = null where email_hmac = ${emailLookup(mail)}`;
    expect(await paramsOf(mail)).toEqual({ kdf: LOGIN_KDF, labels: 1 });
  });

  it('stores what a new account was derived with, a device’s fallback too', async () => {
    for (const kdf of [DEFAULT_KDF, FALLBACK]) {
      const mail = email();
      const up = await new Client(app).json('/api/auth/password/signup', 'POST', {
        email: mail,
        password: 'authkey-new',
        kdf,
      });
      expect(up.status).toBe(200);
      expect(await paramsOf(mail)).toEqual({ kdf, labels: 2 });
      expect((await login(mail, 'authkey-new')).status).toBe(200);
    }
    // 64 MiB × 3 is kept as no value at all, like every row from before.
    const mail = email();
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'authkey-64',
      kdf: LOGIN_KDF,
    });
    expect((await row(mail)).login_kdf).toBeNull();
  });

  it('refuses parameters weaker than LOGIN_KDF, which other apps would refuse to derive with', async () => {
    for (const kdf of [
      { ...LOGIN_KDF, opslimit: 2 },
      { ...LOGIN_KDF, memlimit: 32 * 1024 * 1024, opslimit: 12 },
      { ...LOGIN_KDF, alg: 'argon2i13' },
    ]) {
      const res = await new Client(app).json('/api/auth/password/signup', 'POST', {
        email: email(),
        password: 'authkey-weak',
        kdf,
      });
      expect(res.status, JSON.stringify(kdf)).toBe(400);
    }
  });

  it('is rate-limited per address', async () => {
    const ip = `198.51.100.${(Date.now() % 200) + 1}`;
    const mail = email();
    for (let i = 0; i < 60; i++) expect((await params(mail, ip)).status).toBe(200);
    const over = await params(mail, ip);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: 'too_many_attempts' });
    expect((await params(mail, '198.51.100.250')).status).toBe(200);
  });
});

describe('moving an account to stronger parameters', () => {
  const strengthen = (c: Client, body: object) =>
    c.json('/api/auth/password/strengthen', 'POST', body);

  it('swaps hash and login slot in one request; the old keys log in nowhere afterwards', async () => {
    const { mail, c } = await oldAccount();
    const before = await keysOf(c);
    const blob = blobWith(loginSlot('256', DEFAULT_KDF));
    const res = await strengthen(c, {
      current: 'authkey-64',
      password: 'authkey-256',
      kdf: DEFAULT_KDF,
      keys: { blob, rev: before.rev },
    });
    expect(res.status).toBe(204);
    expect(await paramsOf(mail)).toEqual({ kdf: DEFAULT_KDF, labels: 2 });
    expect(await keysOf(c)).toEqual({ blob, rev: before.rev + 1 });
    // The same password: this session (and every other) stays.
    expect((await c.request('/api/me')).status).toBe(200);
    // An older app derives 64 MiB keys: the normal wrong-password answer, nothing worse (2B).
    const old = await login(mail, 'authkey-64');
    expect(old.status).toBe(401);
    expect(await old.json()).toEqual({ error: 'invalid_credentials' });
    // A new app (or the old one once updated) logs in.
    expect((await login(mail, 'authkey-256')).status).toBe(200);
    // Nothing of the 64 MiB hash is kept.
    const r = await row(mail);
    expect(await verifyPassword('authkey-64', r.password_hash)).toBe(false);
    expect(r.login_kdf).toEqual(DEFAULT_KDF);
  });

  it('changes nothing when the current key is wrong, the blob moved on, or the slot is left out', async () => {
    const { mail, c, blob: oldBlob } = await oldAccount();
    const { rev } = await keysOf(c);
    const blob = blobWith(loginSlot('256', DEFAULT_KDF));
    const tries: [object, number][] = [
      [
        { current: 'wrong-key', password: 'authkey-256', kdf: DEFAULT_KDF, keys: { blob, rev } },
        401,
      ],
      // Another device changed the blob since: the hash mustn't move without it.
      [
        {
          current: 'authkey-64',
          password: 'authkey-256',
          kdf: DEFAULT_KDF,
          keys: { blob, rev: 9 },
        },
        409,
      ],
      // A login slot that stays on the old keys would lock the data away.
      [{ current: 'authkey-64', password: 'authkey-256', kdf: DEFAULT_KDF }, 409],
      // A slot that doesn't say the new parameters, or a passphrase slot instead.
      [
        {
          current: 'authkey-64',
          password: 'authkey-256',
          kdf: DEFAULT_KDF,
          keys: { blob: blobWith(loginSlot('x', FALLBACK)), rev },
        },
        400,
      ],
      [
        {
          current: 'authkey-64',
          password: 'authkey-256',
          kdf: { ...LOGIN_KDF, opslimit: 1 },
          keys: { blob, rev },
        },
        400,
      ],
    ];
    for (const [body, status] of tries) {
      expect((await strengthen(c, body)).status, JSON.stringify(body)).toBe(status);
      expect(await paramsOf(mail)).toEqual({ kdf: LOGIN_KDF, labels: 2 });
      expect(await keysOf(c)).toEqual({ blob: oldBlob, rev });
      expect((await login(mail, 'authkey-64')).status).toBe(200);
    }
  });

  it('moves an account without a login slot (a separate passphrase, or none yet) by its hash', async () => {
    const mail = email();
    const c = new Client(app);
    await c.json('/api/auth/password/signup', 'POST', { email: mail, password: 'authkey-64' });
    expect(
      (await strengthen(c, { current: 'authkey-64', password: 'authkey-256', kdf: DEFAULT_KDF }))
        .status,
    ).toBe(204);
    expect((await login(mail, 'authkey-256')).status).toBe(200);
    expect((await login(mail, 'authkey-64')).status).toBe(401);
  });

  it("moves a hash from todo's labels too, which is then on Ensydo's", async () => {
    const { mail, c } = await oldAccount();
    await sql`update users set password_hash = ${await hashPassword('todo-auth-64')},
      password_labels = null where email_hmac = ${emailLookup(mail)}`;
    const { rev } = await keysOf(c);
    const res = await strengthen(c, {
      current: 'authkey-64',
      oldCurrent: 'todo-auth-64',
      password: 'authkey-256',
      kdf: DEFAULT_KDF,
      keys: { blob: blobWith(loginSlot('256', DEFAULT_KDF)), rev },
    });
    expect(res.status).toBe(204);
    expect(await paramsOf(mail)).toEqual({ kdf: DEFAULT_KDF, labels: 2 });
    expect((await login(mail, 'authkey-64', { oldPassword: 'todo-auth-64' })).status).toBe(401);
  });
});

describe('the key blob follows the account’s parameters', () => {
  it("keeps the slot's kdf when an older app sends the stored slot back without it", async () => {
    const { c } = await oldAccount();
    const { rev } = await keysOf(c);
    const moved = blobWith(loginSlot('256', DEFAULT_KDF));
    await c.json('/api/auth/password/strengthen', 'POST', {
      current: 'authkey-64',
      password: 'authkey-256',
      kdf: DEFAULT_KDF,
      keys: { blob: moved, rev },
    });
    // An older app replaces the recovery slot and knows no `kdf`.
    const { kdf: _, ...stripped } = moved.passphrase as LoginSlot;
    const recovery = { nonce: B64('r2'), ciphertext: B64('c2'), labels: 2 as const };
    const put = await c.json('/api/keys', 'PUT', {
      blob: { ...moved, passphrase: stripped, recovery },
      rev: rev + 1,
    });
    expect(put.status).toBe(200);
    expect((await keysOf(c)).blob).toEqual({ ...moved, recovery });
    // The same app wrapping the slot again with its 64 MiB keys would lock the data away.
    const rewrapped = await c.json('/api/keys', 'PUT', {
      blob: blobWith(loginSlot('6a')),
      rev: rev + 2,
    });
    expect(rewrapped.status).toBe(409);
    expect(await rewrapped.json()).toEqual({ error: 'login_kdf' });
    expect((await keysOf(c)).blob).toEqual({ ...moved, recovery });
  });

  it("refuses a login slot on other parameters than the account's", async () => {
    const { c } = await oldAccount();
    const { rev } = await keysOf(c);
    const put = await c.json('/api/keys', 'PUT', {
      blob: blobWith(loginSlot('256', DEFAULT_KDF)),
      rev,
    });
    expect(put.status).toBe(409);
  });

  it('a password change stores the new parameters with the slot; one from an older app goes back to 64 MiB', async () => {
    const { mail, c } = await oldAccount();
    let { rev } = await keysOf(c);
    const change = (body: object) => c.json('/api/auth/password/change', 'POST', body);
    const mismatched = await change({
      current: 'authkey-64',
      password: 'authkey-2-256',
      kdf: DEFAULT_KDF,
      keys: { blob: blobWith(loginSlot('2')), rev },
    });
    expect(mismatched.status).toBe(400);
    const res = await change({
      current: 'authkey-64',
      password: 'authkey-2-256',
      kdf: DEFAULT_KDF,
      keys: { blob: blobWith(loginSlot('2', DEFAULT_KDF)), rev },
    });
    expect(res.status).toBe(204);
    expect(await paramsOf(mail)).toEqual({ kdf: DEFAULT_KDF, labels: 2 });
    rev++;
    // An app from before sends no kdf: its keys are 64 MiB ones, and so is its slot.
    const older = await change({
      current: 'authkey-2-256',
      password: 'authkey-3-64',
      keys: { blob: blobWith(loginSlot('3')), rev },
    });
    expect(older.status).toBe(204);
    expect(await paramsOf(mail)).toEqual({ kdf: LOGIN_KDF, labels: 2 });
    expect((await login(mail, 'authkey-3-64')).status).toBe(200);
  });

  it('a reset stores the new parameters, and starting over keeps them for the new account', async () => {
    for (const startOver of [false, true]) {
      const { mail } = await oldAccount();
      const token = (await createPasswordReset(sql, mail))!;
      const res = await new Client(app).json('/api/auth/password/reset', 'POST', {
        token,
        email: mail,
        password: 'authkey-reset-256',
        kdf: DEFAULT_KDF,
        ...(startOver
          ? { startOver: true }
          : { keys: { blob: blobWith(loginSlot('r', DEFAULT_KDF)), rev: 1 } }),
      });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await paramsOf(mail)).toEqual({ kdf: DEFAULT_KDF, labels: 2 });
      expect((await login(mail, 'authkey-reset-256')).status).toBe(200);
    }
  });

  it("the admin's set-password puts the account on 64 MiB, which every app derives with", async () => {
    const mail = email();
    await new Client(app).json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'authkey-256',
      kdf: DEFAULT_KDF,
    });
    const { id } = await row(mail);
    await setPassword(sql, id, await hashPassword('authkey-admin-64'), null);
    expect(await paramsOf(mail)).toEqual({ kdf: LOGIN_KDF, labels: 2 });
  });
});
