/**
 * A browser-like client of the server for the sync tests (sync-engine, keyed-ids, old-labels):
 * its own cookies, and sync bodies translated to and from JSON.
 */
import { SYNC_PROTOCOL } from '@ensydo/kernel/protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/kernel/wire';
import postgres from 'postgres';
import { afterAll } from 'vitest';
import { TEST_DATABASE_URL } from './env';
import type { TestServer } from './server';

/**
 * The tests' database with bigints (seqs) as numbers, as the devices hold them (safe up to 2^53);
 * closed after the file.
 */
export function numericSql() {
  const sql = postgres(TEST_DATABASE_URL, {
    onnotice: () => {},
    types: {
      bigint: {
        to: 20,
        from: [20],
        serialize: (x: number) => String(x),
        parse: (x: string) => Number(x),
      },
    },
  });
  afterAll(() => sql.end());
  return sql;
}

/** The password of the accounts `Client.login` makes */
export const LOGIN_PASSWORD = 'test-password-1';
/** The names `Client.login` signed up already (in this file) */
const signedUp = new Set<string>();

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
}

export class Client {
  readonly jar = new Jar();

  constructor(private readonly app: TestServer) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.jar.header) headers.set('cookie', this.jar.header);
    const res = await this.app.request(path, { ...init, headers });
    this.jar.store(res);
    return res;
  }

  json(path: string, method: string, body: unknown) {
    if (path.startsWith('/api/sync/')) return this.sync(path, method, body);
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
    // This build's protocol, unless the test says which.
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
   * signed up through the API on its first login (the server takes addresses as verified).
   */
  async login(name: string): Promise<void> {
    const email = `${name}@example.test`.toLowerCase();
    const first = !signedUp.has(email);
    const res = await this.json(`/api/auth/password/${first ? 'signup' : 'login'}`, 'POST', {
      email,
      password: LOGIN_PASSWORD,
    });
    if (!res.ok) throw new Error(`login as ${name} failed: ${res.status} ${await res.text()}`);
    signedUp.add(email);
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
