import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { sleep } from './random';

const ROOT = join(import.meta.dirname, '../../..');
const ADMIN =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo';
/** debug, release or a directory of its own: which of cargo's builds runs (server, core device) */
export const BUILD = resolve(ROOT, 'crates/target', process.env.REAL_CLIENTS_BUILD ?? 'debug');

const freePort = () =>
  new Promise<number>((done, failed) => {
    const s = createServer();
    s.on('error', failed);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => done(port));
    });
  });

/** The real server on a database of its own, as the image runs it; killed and started at will */
export class Server {
  #process: ChildProcess | undefined;
  #stopping = false;
  restarts = 0;

  private constructor(
    readonly dir: string,
    readonly db: string,
    readonly port: number,
  ) {}

  static async start(dir: string, db: string) {
    mkdirSync(join(dir, 'files'), { recursive: true });
    const psql = (sql: string) => execFileSync('psql', ['-q', ADMIN, '-c', sql], { stdio: 'pipe' });
    psql(`drop database if exists ${db} with (force)`);
    psql(`create database ${db}`);
    const server = new Server(dir, db, await freePort());
    await server.up();
    return server;
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }
  get #database() {
    return ADMIN.replace(/\/[^/]*$/, `/${this.db}`);
  }

  async up() {
    this.#stopping = false;
    const log = createWriteStream(join(this.dir, 'server.log'), { flags: 'a' });
    const child = spawn(join(BUILD, 'ensydo-server'), {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: this.#database,
        // The e2e servers' fixed data key (dev/e2e-server.sh)
        ENSYDO_DATA_KEY: 'CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=',
        ENSYDO_FILES_DIR: join(this.dir, 'files'),
        ENSYDO_STATIC_DIR: join(ROOT, 'apps/web/build'),
        HOST: '127.0.0.1',
        PORT: String(this.port),
        ENSYDO_APP_URL: this.url,
        ENSYDO_PASSWORD_SIGNUP: 'open',
        ENSYDO_USER_DISCOVERY: 'on',
        ENSYDO_ANDROID_RELEASES: 'off',
        ENSYDO_TELEMETRY_DEFAULT: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    this.#process = child;
    for (let i = 0; i < 240; i++) {
      if (child.exitCode !== null)
        throw new Error(`the server ended (${child.exitCode}): ${this.log().slice(-2000)}`);
      const ok = await fetch(`${this.url}/api/health`).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) return;
      await sleep(100);
    }
    throw new Error(`the server didn't start: ${this.log().slice(-2000)}`);
  }

  /** `kill`: at once, as a crash; else as a deploy stops it */
  async down(kill: boolean) {
    const child = this.#process;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    this.#stopping = true;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill(kill ? 'SIGKILL' : 'SIGTERM');
    const late = setTimeout(() => child.kill('SIGKILL'), 15_000);
    await gone;
    clearTimeout(late);
  }

  async restart(kill: boolean) {
    this.restarts++;
    await this.down(kill);
    await this.up();
  }

  /** It ended by itself */
  get crashed() {
    const p = this.#process;
    return !this.#stopping && !!p && (p.exitCode !== null || p.signalCode !== null);
  }

  log = () => readFileSync(join(this.dir, 'server.log'), 'utf8');

  /** Everything the server keeps, as text: bytes too, where they are text */
  dump = () => {
    const tables = this.rows<{ name: string }>(
      "select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')",
    );
    const copies = tables.flatMap(({ name }) => ['-c', `copy ${name} to stdout`]);
    return execFileSync(
      'psql',
      [
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        this.#database,
        '-c',
        "set bytea_output = 'escape'",
        ...copies,
      ],
      { encoding: 'latin1', maxBuffer: 2 ** 30 },
    );
  };

  rows = <T>(sql: string): T[] => {
    const out = execFileSync(
      'psql',
      ['-qAt', this.#database, '-c', `select coalesce(json_agg(q), '[]') from (${sql}) q`],
      { encoding: 'utf8', maxBuffer: 2 ** 30 },
    );
    return JSON.parse(out) as T[];
  };

  async remove() {
    await this.down(true);
    execFileSync('psql', ['-q', ADMIN, '-c', `drop database if exists ${this.db} with (force)`], {
      stdio: 'pipe',
    });
  }
}
