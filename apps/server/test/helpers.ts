import { createHash } from 'node:crypto';
import { SYNC_PROTOCOL } from '@ensydo/core/protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/core/wire';
import { afterAll, vi } from 'vitest';
import { runCli } from '../src/admin-cli';
import { createApp } from '../src/app';
import { createPasswordUser } from '../src/auth';
import { connect } from '../src/db';
import { hashPassword } from '../src/passwords';
import { TEST_APP_URL, TEST_DATA_KEY, testConfig } from './env';

export function setupApp() {
  const sql = connect(testConfig.databaseUrl);
  const app = createApp({ config: testConfig, sql });
  afterAll(() => sql.end());
  return { app, sql };
}

export type TestApp = ReturnType<typeof createApp>;

/** The password of the accounts `Client.login` makes */
export const LOGIN_PASSWORD = 'test-password-1';
/** Where `Client.login` makes its accounts (connects on first use) */
const loginSql = connect(testConfig.databaseUrl);
afterAll(() => loginSql.end());
let loginHash: Promise<string> | undefined;

/** Collects Set-Cookie headers into a Cookie header value. */
export class Jar {
  private cookies = new Map<string, string>();
  store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair!.indexOf('=');
      const name = pair!.slice(0, i);
      const value = pair!.slice(i + 1);
      if (value === '' || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  get header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  get(name: string) {
    return this.cookies.get(name);
  }
}

/** A browser-like client: talks to the app in-process, with its cookies. */
/** A made-up X-Wing public key (1216 bytes, base64) that follows from `seed`: tests only. */
export const kemKeyFor = (seed: string) => {
  const block = createHash('sha256').update(`kem\0${seed}`).digest();
  return Buffer.concat(Array.from({ length: 38 }, () => block))
    .subarray(0, 1216)
    .toString('base64');
};

export class Client {
  readonly jar = new Jar();

  constructor(private readonly app: TestApp) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.jar.header) headers.set('cookie', this.jar.header);
    const res = await this.app.request(new URL(path, TEST_APP_URL).href, { ...init, headers });
    this.jar.store(res);
    return res;
  }

  json(path: string, method: string, body: unknown) {
    if (path.startsWith('/api/sync/')) return this.sync(path, method, body);
    // Registering a key says the protocol too (since the identity reset), unless the test does;
    // and, as making an agent does, a post-quantum key (oy3ABmLw): one made from the X25519
    // key, so the same each time.
    const keys = path === '/api/identity' || (path === '/api/agents' && method === 'POST');
    if (keys && body && typeof body === 'object') {
      const given = body as { protocol?: number; publicKey?: unknown; kemPublicKey?: string };
      body = {
        ...('protocol' in given || path !== '/api/identity' ? {} : { protocol: SYNC_PROTOCOL }),
        ...('kemPublicKey' in given || !('publicKey' in given)
          ? {}
          : { kemPublicKey: kemKeyFor(String(given.publicKey)) }),
        ...given,
      };
    }
    return this.request(path, {
      method,
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  }

  /**
   * Sync bodies are MessagePack with ciphertexts as bytes (wire.ts). Tests write and read them
   * as JSON with base64 ciphertexts, so this translates both ways.
   */
  private async sync(path: string, method: string, body: unknown): Promise<Response> {
    // This build's protocol, unless the test says which (an old build's: `protocol: undefined`).
    const sent =
      body && typeof body === 'object' && !('protocol' in body)
        ? { protocol: SYNC_PROTOCOL, ...body }
        : body;
    const res = await this.request(path, {
      method,
      body: encodeWire(convert(sent, (c) => Buffer.from(c as string, 'base64'))),
      headers: { 'content-type': WIRE_TYPE },
    });
    if (res.headers.get('content-type') !== WIRE_TYPE) return res;
    const decoded = decodeWire(new Uint8Array(await res.arrayBuffer()));
    const json = convert(decoded, (c) => Buffer.from(c as Uint8Array).toString('base64'));
    return new Response(JSON.stringify(json), {
      status: res.status,
      headers: { 'content-type': 'application/json' },
    });
  }

  /**
   * Signs in as `name`: the password account `<name>@example.test` (password LOGIN_PASSWORD),
   * made in the database on its first login, so no sign-up code or mail is involved (as the mock
   * single sign-on's logins were; names starting with `unverified` get an unconfirmed address).
   */
  async login(name: string): Promise<void> {
    const email = `${name}@example.test`.toLowerCase();
    loginHash ??= hashPassword(LOGIN_PASSWORD);
    await createPasswordUser(
      loginSql,
      email,
      await loginHash,
      null,
      !name.startsWith('unverified'),
    );
    const res = await this.json('/api/auth/password/login', 'POST', {
      email,
      password: LOGIN_PASSWORD,
    });
    if (!res.ok) throw new Error(`login as ${name} failed: ${res.status} ${await res.text()}`);
  }
}

/** `value` with every `ciphertext` property passed through `fn`. */
function convert(value: unknown, fn: (c: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((x) => convert(x, fn));
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, x]) => [
      k,
      k === 'ciphertext' && x != null ? fn(x) : convert(x, fn),
    ]),
  );
}

/** The last code each address was mailed (nLGOWYoo), noted by the tests' mail functions. */
export const mailedCodes = new Map<string, string>();
/** Every address noteCode saw a mail to */
const mailed = new Set<string>();

/** For a test's mail function: notes a code mail's code ("<code> is your Ensydo code"). */
export function noteCode(to: string, subject: string) {
  mailed.add(to);
  const code = /^(\d{6}) /.exec(subject)?.[1];
  if (code) mailedCodes.set(to, code);
}

/**
 * Waits for a mail to `to` that noteCode sees: the auth routes store codes and send mail after
 * answering. Forget an earlier one with `forgetMail`.
 */
export const waitForMail = (to: string) =>
  vi.waitFor(
    () => {
      if (!mailed.has(to)) throw new Error(`no mail to ${to} yet`);
    },
    { timeout: 5000, interval: 5 },
  );

export const forgetMail = (to: string) => {
  mailed.delete(to);
  mailedCodes.delete(to);
};

/**
 * Signs up like the app: on a server with email, asks for the code first and sends it along
 * (its mail function must call noteCode). Without email the code request is a 404 and skipped.
 */
export async function signUp(
  c: Client,
  body: { email: string; password: string; [key: string]: unknown },
): Promise<Response> {
  const email = body.email.trim().toLowerCase();
  forgetMail(email);
  // An invitation sent to this same address is the proof: no code (as the join page does).
  if (body.invite) {
    const peek = await c.json('/api/auth/invitation', 'POST', { token: body.invite });
    const invited = peek.ok ? ((await peek.json()) as { email: string }).email : null;
    if (invited?.toLowerCase() === email) return c.json('/api/auth/password/signup', 'POST', body);
  }
  const asked = await c.json('/api/auth/signup/code', 'POST', {
    email,
    ...(body.invite ? { invite: body.invite } : {}),
  });
  // A code, or a mail that the address has an account already.
  if (asked.status === 204) await waitForMail(email);
  const code = mailedCodes.get(email);
  return c.json('/api/auth/password/signup', 'POST', { ...body, ...(code ? { code } : {}) });
}

/**
 * The admin CLI (src/cli.ts) in-process, against the test database: what the process would print
 * and its exit code, without starting tsx per command (~1 s each, 20 s on a busy box; jGU1YKBq).
 */
export async function adminCli(
  args: string[],
  { env = {}, password = '' }: { env?: Record<string, string>; password?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(args, {
    env: {
      ...process.env,
      DATABASE_URL: testConfig.databaseUrl,
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ...env,
    },
    out: (line) => void (stdout += `${line}\n`),
    err: (line) => void (stderr += `${line}\n`),
    password: async () => password,
  });
  return { code, stdout, stderr };
}
