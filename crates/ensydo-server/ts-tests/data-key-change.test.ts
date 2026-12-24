/**
 * Changing the data key with the real server (data_key_change.rs): signing in with a password,
 * two-step codes and a passkey before, during and after, while a server with the old key still
 * runs, and the way back. What the change does to the rows: tests/data_key.rs.
 */
import { createHmac } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TestAuthenticator } from './authenticator';
import { ADMIN_DATABASE_URL, TEST_DB } from './env';
import { freePort, start, stopped } from './server';

const DB = `${TEST_DB}_data_key`;
const DATABASE_URL = ADMIN_DATABASE_URL.replace(/\/[^/]+$/, `/${DB}`);
const [OLD, NEW] = [1, 2].map((n) => Buffer.alloc(32, n).toString('base64')) as [string, string];
const PASSWORD = 'correct horse battery';

const admin = postgres(ADMIN_DATABASE_URL, { onnotice: () => {} });
const sql = postgres(DATABASE_URL, { onnotice: () => {} });
const running = new Set<ChildProcess>();
let appUrl = '';
let addresses = 0;

beforeAll(async () => {
  await admin.unsafe(`drop database if exists ${DB} with (force)`);
  await admin.unsafe(`create database ${DB}`);
  appUrl = `http://localhost:${await freePort()}`;
});
afterAll(async () => {
  await Promise.all([...running].map(stopped));
  await sql.end();
  await admin.unsafe(`drop database if exists ${DB} with (force)`);
  await admin.end();
});

class Server {
  log = '';
  private child!: ChildProcess;
  private url = '';

  static async start(key: string, old?: string): Promise<Server> {
    const server = new Server();
    const port = await freePort();
    server.url = `http://localhost:${port}`;
    server.child = await start(
      {
        DATABASE_URL,
        ENSYDO_DATA_KEY: key,
        ...(old ? { ENSYDO_DATA_KEY_OLD: old } : {}),
        ENSYDO_APP_URL: appUrl,
        HOST: '127.0.0.1',
        PORT: String(port),
        ENSYDO_PASSWORD_SIGNUP: 'open',
        ENSYDO_EMAILS_VERIFIED: 'true',
        ENSYDO_ANDROID_RELEASES: 'off',
        ENSYDO_TELEMETRY_DEFAULT: 'off',
      },
      (text) => (server.log += text),
    );
    running.add(server.child);
    return server;
  }

  async stop() {
    await stopped(this.child);
    running.delete(this.child);
  }

  /** A request from an address of its own (no per-address limit), its cookie and JSON answer. */
  async call(path: string, body?: unknown, cookie = '') {
    const n = addresses++;
    const res = await fetch(this.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.18.${n >> 8}.${n & 255}`,
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      cookie: res.headers.getSetCookie()[0]?.split(';')[0] ?? '',
      json: (text.startsWith('{') ? JSON.parse(text) : {}) as Answer,
    };
  }

  signUp = (email: string) => this.call('/api/auth/password/signup', { email, password: PASSWORD });
  logIn = (email: string, password = PASSWORD) =>
    this.call('/api/auth/password/login', { email, password });
  whoIs = async (cookie: string) => (await this.call('/api/me', undefined, cookie)).json;

  /** The password, then `code`. */
  async logInWithCode(email: string, code: string) {
    const { twoStep } = (await this.logIn(email)).json;
    expect(twoStep, 'the password alone asks for the second step').toBeTruthy();
    return this.call('/api/auth/two-step', { challenge: twoStep, code });
  }

  async logInWithPasskey(auth: TestAuthenticator) {
    const { flow, options } = (await this.call('/api/auth/passkey/options', {})).json;
    return this.call('/api/auth/passkey', { flow, credential: auth.signIn(options) });
  }
}

/** What the routes used here answer with. */
interface Answer {
  id: string;
  twoStep: string;
  secret: string;
  codes: string[];
  flow: string;
  options: { challenge: string };
}

/** The authenticator app's code now, for a base32 secret; earlier codes count again. */
async function appCode(secret: string): Promise<string> {
  await sql`update totp_factors set last_step = 0`;
  const bits = [...secret]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(step).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

it('signs people in before, during and after a change of the data key, and after the way back', async () => {
  const before = await Server.start(OLD);
  const plain = await before.signUp('plain@example.test');
  expect(plain.status).toBe(200);
  const two = await before.signUp('two@example.test');
  const { secret } = (await before.call('/api/two-step/setup', {}, two.cookie)).json;
  const confirm = { code: await appCode(secret) };
  const { codes } = (await before.call('/api/two-step/confirm', confirm, two.cookie)).json;
  const auth = new TestAuthenticator(appUrl);
  const { flow, options } = (await before.call('/api/passkeys/options', {}, plain.cookie)).json;
  const credential = auth.register(options);
  const registered = await before.call(
    '/api/passkeys',
    { flow, credential, key: null },
    plain.cookie,
  );
  expect(registered.status).toBe(201);
  const { id } = await before.whoIs(plain.cookie);

  /** Every way in works on `server`, and a session from before is still one. */
  const allSignIn = async (server: Server, backupCode: string) => {
    for (const res of [
      await server.logIn('Plain@example.test'),
      await server.logInWithPasskey(auth),
    ]) {
      expect(res.status).toBe(200);
      expect((await server.whoIs(res.cookie)).id).toBe(id);
    }
    expect((await server.logIn('plain@example.test', 'not the password')).status).toBe(401);
    const byApp = await server.logInWithCode('two@example.test', await appCode(secret));
    expect(byApp.status).toBe(200);
    expect((await server.logInWithCode('two@example.test', backupCode)).status).toBe(200);
    expect((await server.logInWithCode('two@example.test', backupCode)).status).not.toBe(200);
    expect(await server.whoIs(plain.cookie)).toMatchObject({ id, email: 'plain@example.test' });
    expect((await server.signUp('PLAIN@example.test')).status).toBe(409);
  };
  await allSignIn(before, codes[0]!);

  // The server with the old key goes on until the new one is up. People signing in there meanwhile
  // get in or an error; a sign-in that waited for the change finds nobody under the old key (401).
  let changing = true;
  const meanwhile = (async () => {
    const seen = new Set<number>();
    while (changing) seen.add((await before.logIn('plain@example.test')).status);
    return seen;
  })();
  const after = await Server.start(NEW, OLD);
  changing = false;
  for (const status of await meanwhile) expect([200, 401, 429, 500]).toContain(status);
  expect(after.log).toMatch(
    /data key: changed\. Everything is under ENSYDO_DATA_KEY alone \(key ID 2; \d+ sealed values opened, \d+ hashes checked\)\. ENSYDO_DATA_KEY_OLD isn't needed: remove it/,
  );
  // An address that's taken stays taken there too, and nobody new gets in under the old key.
  for (const email of ['plain@example.test', 'new@example.test'])
    expect((await before.signUp(email)).status).toBe(500);
  expect((await before.logIn('plain@example.test')).status).toBe(500);
  expect((await before.call('/api/me', undefined, plain.cookie)).status).toBe(500);
  await before.stop();
  await allSignIn(after, codes[1]!);
  expect((await after.signUp('new@example.test')).status).toBe(200);
  await after.stop();

  // Both keys still set: the proof is in the log again. Then without the old one.
  const again = await Server.start(NEW, OLD);
  expect(again.log).toMatch(/data key: Everything is under ENSYDO_DATA_KEY alone \(key ID 2;/);
  expect(again.log).not.toContain('changing it');
  await again.stop();
  const alone = await Server.start(NEW);
  await allSignIn(alone, codes[2]!);
  await alone.stop();

  // The old key alone, or a wrong one with it, doesn't start.
  await expect(Server.start(OLD)).rejects.toThrow('a key this database had before');
  await expect(Server.start(OLD, OLD)).rejects.toThrow('a key this database had before');

  // The way back: the two swapped.
  const back = await Server.start(OLD, NEW);
  await allSignIn(back, codes[3]!);
  for (const n of [OLD, NEW]) expect(before.log + after.log + back.log).not.toContain(n);
}, 120_000);
