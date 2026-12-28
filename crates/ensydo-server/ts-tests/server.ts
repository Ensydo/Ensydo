/**
 * The Rust server (crates/ensydo-server) for a test file: the binary at ENSYDO_SERVER_BIN (else
 * crates/target/debug/ensydo-server, `cargo build -p ensydo-server`) on the tests' database, on a
 * free port, stopped after the file. With `mail`, its mail goes to an SMTP sink here, and
 * `mailedCodes` has each address's newest code. Requests reach it through a proxy here that gives
 * each one an address of its own (X-Forwarded-For), so the CLI's many sign-ups from one machine
 * don't hit the per-address limits, as the e2e helpers' own addresses don't.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHmac, hkdfSync, randomInt } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll } from 'vitest';
import { TEST_DATA_KEY, TEST_DATABASE_URL } from './env';

const BIN =
  process.env.ENSYDO_SERVER_BIN ??
  new URL('../../target/debug/ensydo-server', import.meta.url).pathname;

/**
 * The server's admin command line (`ensydo-server <command>`, admin_cli.rs) on the tests'
 * database: what it printed. Throws when it exits with an error.
 */
export const serverCli = (args: string[]): string =>
  execFileSync(BIN, args, {
    env: {
      PATH: process.env.PATH ?? '',
      DATABASE_URL: TEST_DATABASE_URL,
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
    },
    encoding: 'utf8',
  });

/**
 * Starts the binary with `env` (its PORT included) and waits for /api/health. `onLog` gets what it
 * prints.
 */
export async function start(
  env: Record<string, string>,
  onLog?: (text: string) => void,
): Promise<ChildProcess> {
  const child = spawn(BIN, [], {
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', onLog ? 'pipe' : 'ignore', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (d) => onLog?.(String(d)));
  child.stderr!.on('data', (d) => onLog?.(String(d)));
  child.stderr!.on('data', (d) => (log = (log + d).slice(-4000)));
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the server stopped:\n${log}`);
    const ok = await fetch(`http://127.0.0.1:${env.PORT}/api/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return child;
    if (Date.now() > deadline) throw new Error(`the server didn't start:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Stops a server `start` started. */
export const stopped = async (child: ChildProcess) => {
  if (child.exitCode !== null) return;
  const exit = new Promise((r) => child.once('exit', r));
  child.kill();
  await exit;
};

let addresses = 0;
/** A forwarding proxy to `port` that sends each request from another 198.18.0.0/15 address. */
function ownAddresses(port: number) {
  return createHttpServer((req, res) => {
    const n = addresses++;
    const up = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, 'x-forwarded-for': `198.18.${(n >> 8) & 255}.${n & 255}` },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
}

/**
 * A port nothing listens on, for a server that binds it a moment later. Picked at random below the
 * ports the system hands out itself (from 32768 on Linux): one of those could go to another test
 * file's connection or server in between.
 */
export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const port = randomInt(20_000, 32_000);
    const s = createServer();
    s.once('error', (err: NodeJS.ErrnoException) =>
      err.code === 'EADDRINUSE' ? resolve(freePort()) : reject(err),
    );
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(port)));
  });

/** A minimal SMTP server that keeps each message's recipients and text (no TLS, no auth). */
function smtpSink(onMail: (to: string[], data: string) => void) {
  return createServer((c) => {
    let to: string[] = [];
    let data: string | undefined;
    let buf = '';
    c.write('220 sink\r\n');
    c.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (data !== undefined) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          data += buf.slice(0, end);
          buf = buf.slice(end + 5);
          onMail(to, data);
          data = undefined;
          to = [];
          c.write('250 ok\r\n');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') c.write('250 sink\r\n');
        else if (verb === 'RCPT') {
          to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
          c.write('250 ok\r\n');
        } else if (verb === 'DATA') {
          data = '';
          c.write('354 go on\r\n');
        } else if (verb === 'QUIT') c.end('221 bye\r\n');
        else c.write('250 ok\r\n');
      }
    });
    c.on('error', () => {});
  });
}

/** The newest sign-in or sign-up code mailed to each address (`mail: true`). */
export const mailedCodes = new Map<string, string>();

/** users.email_hmac for an address under the tests' data key (data_key.rs `lookup`). */
export function emailLookup(email: string): Buffer {
  const secret = Buffer.from(TEST_DATA_KEY, 'base64');
  const key = Buffer.from(
    hkdfSync('sha256', secret, Buffer.alloc(0), 'ensydo data key\0lookup', 32),
  );
  const mac = createHmac('sha256', key).update('email\0' + email.trim().toLowerCase());
  // The key's ID first (data_key.rs FIRST_KEY_ID)
  return Buffer.concat([Buffer.from([1]), mac.digest()]);
}

export interface TestServer {
  /** Where the server is (its ENSYDO_APP_URL) */
  url: string;
  /** Like Hono's `app.request`: a request to the server, by path or by a URL on any origin */
  request(input: string, init?: RequestInit): Promise<Response>;
}

/** Starts the server before the file's tests and stops it after them. */
export function setupServer(opts: { mail?: boolean; env?: Record<string, string> } = {}) {
  const sql = postgres(TEST_DATABASE_URL, { onnotice: () => {} });
  const server: TestServer = {
    url: '',
    request: (input, init) => {
      const u = new URL(input, server.url);
      return fetch(new URL(u.pathname + u.search, server.url), init);
    },
  };
  const files = mkdtempSync(join(tmpdir(), 'ensydo-files-'));
  let stop = async () => {};
  let settings: Record<string, string> = {};
  /**
   * Starts a second process of the server on the same settings (database, files, billing): its
   * start runs the hourly jobs once at once (the files' cleanup, files.rs; the trial sweep,
   * trial.rs). Stops it once `done` holds.
   */
  const runJobs = async (done: () => Promise<boolean>) => {
    const child = await start({ ...settings, PORT: String(await freePort()) });
    try {
      const deadline = Date.now() + 20_000;
      while (!(await done())) {
        if (Date.now() > deadline) throw new Error("the server's jobs didn't get it done");
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      await stopped(child);
    }
  };
  beforeAll(async () => {
    if (!existsSync(BIN))
      throw new Error(`no server binary at ${BIN}: cargo build -p ensydo-server`);
    const port = await freePort();
    const proxy = ownAddresses(port);
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    server.url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const env: Record<string, string> = {
      DATABASE_URL: TEST_DATABASE_URL,
      ENSYDO_DATA_KEY: TEST_DATA_KEY,
      ENSYDO_APP_URL: server.url,
      HOST: '127.0.0.1',
      PORT: String(port),
      ENSYDO_FILES_DIR: files,
      ENSYDO_MAX_FILE_MB: '1',
      ENSYDO_QUOTA_MB: '3',
      ENSYDO_PASSWORD_SIGNUP: 'open',
      // Without mail, addresses count as verified (no code to send); with it, a code proves them.
      ENSYDO_EMAILS_VERIFIED: opts.mail ? 'false' : 'true',
      ENSYDO_USER_DISCOVERY: 'on',
      ENSYDO_VAPID_SUBJECT: 'mailto:ensydo@app.test',
      ENSYDO_AUTH_MAILS_PER_HOUR: '100000',
      ENSYDO_ANDROID_RELEASES: 'off',
      ENSYDO_TELEMETRY_DEFAULT: 'off',
      ENSYDO_FEEDBACK: 'on',
      ENSYDO_USAGE_STATS: 'on',
      ...opts.env,
    };
    let sink: ReturnType<typeof smtpSink> | undefined;
    if (opts.mail) {
      sink = smtpSink((to, data) => {
        const code = /\b(\d{6})\b/.exec(data)?.[1];
        if (code) for (const t of to) mailedCodes.set(t, code);
      });
      const smtpPort = await freePort();
      await new Promise<void>((r) => sink!.listen(smtpPort, '127.0.0.1', r));
      Object.assign(env, {
        ENSYDO_SMTP_HOST: '127.0.0.1',
        ENSYDO_SMTP_PORT: String(smtpPort),
        ENSYDO_SMTP_SECURITY: 'off',
        ENSYDO_SMTP_FROM: 'ensydo@app.test',
      });
    }
    const child = await start(env);
    settings = env;
    stop = async () => {
      await stopped(child);
      sink?.close();
      proxy.closeAllConnections();
      proxy.close();
    };
  });
  afterAll(async () => {
    await stop();
    await sql.end();
    rmSync(files, { recursive: true, force: true });
  });
  return { app: server, sql, runJobs };
}
