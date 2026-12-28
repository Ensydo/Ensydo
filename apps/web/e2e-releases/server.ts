import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { E2E_DATA_KEY, e2eDatabaseUrl } from '../e2e/helpers';

/**
 * One server at one address, as people's: `deploy` stops the running release and starts another
 * with its own web build on the same database and files. The releases are directories with
 * `ensydo-server` and `public` in them, as in the image (dev/releases-e2e.sh fetches them).
 */
export type Release = 'old' | 'new';

const DIRS: Record<Release, string | undefined> = {
  old: process.env.RELEASE_OLD,
  new: process.env.RELEASE_NEW,
};

const url = new URL(process.env.E2E_BASE_URL!);
const files = mkdtempSync(join(tmpdir(), 'ensydo-releases-'));
let running: ChildProcess | undefined;

export async function stop() {
  front?.close();
  front?.closeAllConnections();
  front = undefined;
  const child = running;
  running = undefined;
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((done) => child.once('exit', done));
  child.kill('SIGTERM');
  await gone;
}

/**
 * What answers a request in place of the running server: a page or a script, or nothing (it goes on
 * to the server, once the promise is done).
 */
export type Between = (path: string) => Promise<string | void> | string | void;
let front: Server | undefined;

/** A file of a release's web build, as its server sends it */
export const fileOf = (release: Release, name: string) =>
  readFileSync(join(DIRS[release]!, 'public', name), 'utf8');

/** `between` at the servers' address, the server itself one port further */
async function inFront(between: Between, port: number) {
  front = createServer((req, res) => {
    void (async () => {
      const text = await between(req.url!);
      if (typeof text === 'string') {
        const type = req.url!.endsWith('.js') ? 'text/javascript' : 'text/html';
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }).end(text);
        return;
      }
      const { method, headers } = req;
      const on = request({ host: url.hostname, port, path: req.url, method, headers }, (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      });
      on.on('error', () => res.destroy());
      res.on('close', () => on.destroy());
      req.pipe(on);
    })();
  });
  await new Promise<void>((done) => front!.listen(Number(url.port), url.hostname, done));
}

/** `release`'s server at the address, with the web build of `web`: its own, but for older clients */
export async function start(release: Release, between?: Between, web: Release = release) {
  const [dir, pages] = [DIRS[release], DIRS[web]];
  if (!dir || !pages)
    throw new Error('RELEASE_OLD and RELEASE_NEW: run it with dev/releases-e2e.sh');
  const port = Number(url.port) + (between ? 1 : 0);
  const log = openSync(join(files, 'server.log'), 'a');
  const child = spawn(join(dir, 'ensydo-server'), [], {
    stdio: ['ignore', log, log],
    env: {
      ...process.env,
      DATABASE_URL: e2eDatabaseUrl(),
      ENSYDO_DATA_KEY: E2E_DATA_KEY,
      ENSYDO_FILES_DIR: files,
      ENSYDO_STATIC_DIR: join(pages, 'public'),
      HOST: url.hostname,
      PORT: String(port),
      ENSYDO_APP_URL: url.origin,
      ENSYDO_PASSWORD_SIGNUP: 'open',
      ENSYDO_EMAILS_VERIFIED: 'false',
      ENSYDO_USER_DISCOVERY: 'on',
      ENSYDO_VAPID_SUBJECT: 'mailto:e2e@example.test',
      ENSYDO_SMTP_HOST: process.env.RELEASES_SMTP_HOST ?? '127.0.0.1',
      ENSYDO_SMTP_PORT: process.env.RELEASES_SMTP_PORT ?? '1025',
      ENSYDO_SMTP_SECURITY: 'off',
      ENSYDO_SMTP_FROM: 'ensydo@example.test',
      ENSYDO_AUTH_MAILS_PER_HOUR: '100000',
      ENSYDO_ANDROID_RELEASES: 'off',
      ENSYDO_TELEMETRY_DEFAULT: 'off',
    },
  });
  running = child;
  const until = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the ${release} server stopped: ${files}`);
    const up = await fetch(`http://${url.hostname}:${port}/api/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return between && inFront(between, port);
    if (Date.now() > until) throw new Error(`the ${release} server didn't start: ${files}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The release `to` in place of the running one; `meanwhile` while no server answers */
export async function deploy(to: Release, meanwhile?: () => Promise<unknown>, between?: Between) {
  await stop();
  await meanwhile?.();
  await start(to, between);
}
