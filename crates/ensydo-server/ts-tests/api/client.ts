/**
 * The black-box API suite's client (api/README.md): plain HTTP against a running server at
 * API_BASE_URL, with nothing in-process (no database, no app, no server code). What it knows of
 * the server is what any client knows: the routes, the wire format (@ensydo/kernel) and the mail
 * the server sends (through Mailpit's API).
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { join } from 'node:path';
import { MIN_SYNC_PROTOCOL, SYNC_PROTOCOL } from '@ensydo/kernel/protocol';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/kernel/wire';
import { expect, vi } from 'vitest';

function need(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: the API suite runs against a server (README.md)`);
  return value.replace(/\/$/, '');
}

/** The server under test (its APP_URL: passkeys and links are made for it). */
export const BASE = need('API_BASE_URL');
/** Mailpit's web API: the server's mail (sign-up codes, resets) */
export const MAILPIT = need('API_MAILPIT_URL');
/** The same server with BILLING=sandbox (optional: those tests are skipped without it) */
export const BILLING_URL = process.env.API_BILLING_URL?.replace(/\/$/, '');
/** The same server with BILLING=creem and CREEM_WEBHOOK_SECRET=API_CREEM_SECRET (optional) */
export const CREEM_URL = process.env.API_CREEM_URL?.replace(/\/$/, '');
export const CREEM_SECRET = process.env.API_CREEM_SECRET ?? '';

/** Apps the server takes: the oldest, this release's, and one newer than the server. */
export const TAKEN_PROTOCOLS = [MIN_SYNC_PROTOCOL, SYNC_PROTOCOL, SYNC_PROTOCOL + 1];

/** The session cookie on a plain-HTTP server (`__Host-` on HTTPS ones) */
export const SESSION_COOKIE = 'ensydo_session';

/**
 * Every account of a run has its own addresses: the database outlives the run (a second run, or
 * a server that isn't fresh), and an address can sign up once.
 */
const RUN = randomBytes(4).toString('hex');
export const emailFor = (name: string) => `${name}-${RUN}@example.test`.toLowerCase();

/**
 * The run's first account: one for the whole run (vitest.config.ts sets API_RUN once, while RUN is
 * each file's own), so on a fresh database every file can sign in as the instance's admin.
 */
export async function firstPerson(base?: string): Promise<Client> {
  const c = new Client(base);
  await c.login('first-person', `first-person-${process.env.API_RUN ?? RUN}@example.test`);
  return c;
}

/** The password of the accounts `Client.login` makes */
export const LOGIN_PASSWORD = 'test-password-1';

/** Collects Set-Cookie headers into a Cookie header value. */
export class Jar {
  private cookies = new Map<string, string>();
  store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair = ''] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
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
  set(name: string, value: string) {
    this.cookies.set(name, value);
  }
}

/**
 * Where each test file notes the routes it called (method and path), for the route coverage
 * the reporter prints (reporter.ts). Set by the config.
 */
const HITS = process.env.API_HITS_DIR;
function noteHit(method: string, url: string) {
  if (!HITS) return;
  mkdirSync(HITS, { recursive: true });
  appendFileSync(join(HITS, `${process.pid}.txt`), `${method} ${new URL(url).pathname}\n`);
}

/** fetch against the server, noting the route; never follows redirects (tests read them). */
export async function call(url: string, init: RequestInit = {}): Promise<Response> {
  noteHit(init.method ?? 'GET', url);
  return fetch(url, { redirect: 'manual', ...init });
}

/** A made-up X-Wing public key (1216 bytes, base64) that follows from `seed`: tests only. */
export const kemKeyFor = (seed: string) => {
  const block = createHash('sha256').update(`kem\0${seed}`).digest();
  return Buffer.concat(Array.from({ length: 38 }, () => block))
    .subarray(0, 1216)
    .toString('base64');
};

/**
 * A client address of its own, from 198.18.0.0/15 (benchmarks: not a private network, so the
 * server takes it as the client's, believing X-Forwarded-For from the suite's private address).
 * Otherwise the whole suite comes from one address, and the server limits some requests per
 * address (sign-ups, reset mails, passkey challenges).
 */
const anAddress = () => {
  const b = randomBytes(3);
  return `198.${18 + (b[0]! & 1)}.${b[1]}.${b[2]}`;
};

/** A client with its own cookies, like a browser; `base` is the server (BASE by default). */
export class Client {
  readonly jar = new Jar();
  /** Its address (X-Forwarded-For): each client is another device */
  readonly address = anAddress();
  /** The address `login`/`signUp` signed in with */
  email = '';
  /** Sent as `authorization: Bearer …` when set (the apps' and agents' sessions) */
  bearer: string | undefined;

  constructor(readonly base: string = BASE) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.jar.header && !headers.has('cookie')) headers.set('cookie', this.jar.header);
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', this.address);
    if (this.bearer && !headers.has('authorization'))
      headers.set('authorization', `Bearer ${this.bearer}`);
    const res = await call(new URL(path, this.base).href, { ...init, headers });
    this.jar.store(res);
    return res;
  }

  json(path: string, method: string, body: unknown, headers: Record<string, string> = {}) {
    if (path.startsWith('/api/sync/') && path !== '/api/sync/events')
      return this.sync(path, method, body, headers);
    // Registering a key says the protocol too, unless the test does; and a post-quantum key made
    // from the X25519 one, as the apps send (identity and agents).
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
      headers: { 'content-type': 'application/json', ...headers },
    });
  }

  /**
   * Sync bodies are MessagePack with ciphertexts as bytes (wire.ts). Tests write and read them as
   * JSON with base64 ciphertexts, so this translates both ways.
   */
  private async sync(
    path: string,
    method: string,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<Response> {
    // This build's protocol, unless the test says which (an old build's: `protocol: undefined`).
    const sent =
      body && typeof body === 'object' && !('protocol' in body)
        ? { protocol: SYNC_PROTOCOL, ...body }
        : body;
    const res = await this.request(path, {
      method,
      body: encodeWire(convert(sent, (c) => Buffer.from(c as string, 'base64'))),
      headers: { 'content-type': WIRE_TYPE, ...headers },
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
   * Sends `body` over a socket of its own, for a request the server answers before reading it all
   * (a body over a limit): fetch and node:http lose that answer when the server closes the
   * connection while they still write. Plain HTTP/1.1, reading whatever comes back.
   */
  upload(path: string, method: string, body: Uint8Array, headers: Record<string, string> = {}) {
    const url = new URL(path, this.base);
    noteHit(method, url.href);
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    const socket =
      url.protocol === 'https:'
        ? tlsConnect({ host: url.hostname, port, servername: url.hostname })
        : netConnect({ host: url.hostname, port });
    const head = {
      host: url.host,
      'content-type': 'application/octet-stream',
      'content-length': String(body.length),
      'x-forwarded-for': this.address,
      connection: 'close',
      ...(this.jar.header ? { cookie: this.jar.header } : {}),
      ...headers,
    };
    return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
      const got: Buffer[] = [];
      socket.on('data', (d: Buffer) => got.push(d));
      // A broken write is fine: the answer may be in already.
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        const text = Buffer.concat(got).toString('utf8');
        const split = text.indexOf('\r\n\r\n');
        const status = /^HTTP\/1\.[01] (\d{3})/.exec(text)?.[1];
        if (!status || split < 0) return reject(new Error(`no answer to ${method} ${path}`));
        let rest = text.slice(split + 4);
        if (/^transfer-encoding: *chunked/im.test(text.slice(0, split))) {
          let out = '';
          for (;;) {
            const eol = rest.indexOf('\r\n');
            const size = parseInt(rest.slice(0, eol), 16);
            if (!size) break;
            out += rest.slice(eol + 2, eol + 2 + size);
            rest = rest.slice(eol + 2 + size + 2);
          }
          rest = out;
        }
        resolve({ status: Number(status), json: rest ? JSON.parse(rest) : null });
      });
      socket.write(
        `${method} ${url.pathname}${url.search} HTTP/1.1\r\n` +
          Object.entries(head)
            .map(([k, v]) => `${k}: ${v}\r\n`)
            .join('') +
          '\r\n',
      );
      // In chunks, and no more once an answer has come.
      void (async () => {
        for (let at = 0; at < body.length && !got.length && !socket.destroyed; at += 64 * 1024)
          if (!socket.write(body.subarray(at, at + 64 * 1024)))
            await new Promise<void>((r) => {
              socket.once('drain', r);
              socket.once('data', () => r());
              socket.once('close', () => r());
            });
      })();
    });
  }

  /** GET `path` as JSON, expecting 200 */
  async get<T = Record<string, unknown>>(path: string): Promise<T> {
    const res = await this.request(path);
    expect(res.status, `GET ${path}: ${res.status}`).toBe(200);
    return (await res.json()) as T;
  }

  /** The signed-in account (/api/me) */
  me() {
    return this.get<{ id: string; email: string; [k: string]: unknown }>('/api/me');
  }

  /**
   * Signs in as `name`: the account `emailFor(name)` with LOGIN_PASSWORD, signed up through the
   * API the first time (with the code the server mails), signed in after that.
   */
  async login(name: string, email = emailFor(name)): Promise<void> {
    this.email = email;
    const res = await this.json('/api/auth/password/login', 'POST', {
      email,
      password: LOGIN_PASSWORD,
    });
    if (res.ok) return;
    const up = await signUp(this, { email, password: LOGIN_PASSWORD });
    if (!up.ok) throw new Error(`sign-up as ${name} failed: ${up.status} ${await up.text()}`);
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

interface Mail {
  ID: string;
  Subject: string;
  Created: string;
}

/** The mails to `to`, newest first */
export async function mailsTo(to: string): Promise<Mail[]> {
  const query = encodeURIComponent(`to:"${to}"`);
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${query}`);
  return ((await res.json()) as { messages: Mail[] }).messages;
}

/** A mail's plain text */
export async function mailText(id: string): Promise<string> {
  return ((await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Text: string }).Text;
}

/**
 * Waits for a new mail to `to` (one that wasn't among `before`, its IDs) whose subject or text
 * has `match`; returns its subject and text.
 */
export async function waitForMail(
  to: string,
  match: RegExp,
  before: Set<string> = new Set(),
): Promise<{ subject: string; text: string }> {
  return vi.waitFor(
    async () => {
      for (const m of await mailsTo(to)) {
        if (before.has(m.ID)) continue;
        if (match.test(m.Subject)) return { subject: m.Subject, text: await mailText(m.ID) };
        const text = await mailText(m.ID);
        if (match.test(text)) return { subject: m.Subject, text };
      }
      throw new Error(`no mail to ${to} matching ${match} yet`);
    },
    { timeout: 10_000, interval: 100 },
  );
}

/** The IDs of the mails to `to` so far (for waitForMail's `before`) */
export const mailIds = async (to: string) => new Set((await mailsTo(to)).map((m) => m.ID));

/** A code mail's code ("<code> is your Ensydo code"), the next one to `to` after `before` */
export async function codeMailed(to: string, before: Set<string>): Promise<string> {
  const { subject } = await waitForMail(to, /^\d{6} /, before);
  return subject.slice(0, 6);
}

/**
 * Signs up like the app: asks for the code first (unless the server mails none: then the request
 * is a 404) and sends it along.
 */
export async function signUp(
  c: Client,
  body: { email: string; password: string; [key: string]: unknown },
): Promise<Response> {
  const email = body.email.trim().toLowerCase();
  c.email = email;
  const before = await mailIds(email);
  const asked = await c.json('/api/auth/signup/code', 'POST', {
    email,
    ...(body.invite ? { invite: body.invite } : {}),
  });
  // A code, or (an address with an account already) a mail saying so.
  const mail = asked.status === 204 ? await waitForMail(email, /./, before) : undefined;
  const code = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1];
  return c.json('/api/auth/password/signup', 'POST', { ...body, ...(code ? { code } : {}) });
}

/** A signed-in client of `name` (see Client.login) */
export async function loggedIn(name: string, base?: string): Promise<Client> {
  const c = new Client(base);
  await c.login(name);
  return c;
}

/** Random base64 of `n` bytes (made-up keys and ciphertexts) */
export const b64 = (n = 32) => randomBytes(n).toString('base64');
