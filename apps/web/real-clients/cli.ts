import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  field,
  Missed,
  type Act,
  type Device,
  type Kind,
  type Person,
  type Rec,
  type Space,
  type View,
} from './device';
import type { Line } from './proxy';

const CLI = join(import.meta.dirname, '../../cli/dist/ensydo.mjs');
const CLOCK = pathToFileURL(join(import.meta.dirname, 'clock.mjs')).href;

/** What the CLI says when what it was asked for isn't there (any more), or isn't allowed */
const GONE =
  /^(No (task|list|list or area|area|invitation|section) |No comment|".*" matches|.*can only (read|watch)|.*only (the|its) owner|.*isn't in|.*already|.*not a member|.*is a note|.*may not|.*read-only|.*is in the trash)/i;
/** What it says when the connection failed */
const NETWORK =
  /fetch failed|couldn't reach|can't reach|network|ECONN|socket|terminated|503|unavailable|timed? ?out|other side closed|offline|connection/i;

/** The CLI as people have it: one process a command, on a home folder of its own */
export class Cli implements Device {
  readonly #home: string;
  readonly #files: string;
  readonly #wrong: string[] = [];
  readonly #running = new Set<ChildProcess>();
  readonly can: ReadonlySet<Kind> = new Set<Kind>([
    ...(['add', 'title', 'line', 'date', 'priority', 'done', 'reopen', 'trash', 'move'] as const),
    ...(['toSection', 'comment', 'editComment', 'attach', 'list', 'area', 'section'] as const),
    ...(['share', 'role', 'remove', 'accept'] as const),
  ]);

  constructor(
    readonly name: string,
    readonly person: Person,
    readonly line: Line,
    readonly off: number,
    dir: string,
    readonly log: (what: string) => void,
  ) {
    this.#home = join(dir, name);
    this.#files = join(dir, `${name}-files`);
    mkdirSync(this.#home, { recursive: true });
    mkdirSync(this.#files, { recursive: true });
  }

  #run(...args: string[]) {
    const child = spawn(process.execPath, ['--import', CLOCK, CLI, ...args], {
      env: {
        PATH: process.env.PATH,
        HOME: this.#home,
        ENSYDO_HOME: this.#home,
        ENSYDO_PASSWORD: this.person.password,
        CLOCK_OFF: String(this.off),
        TZ: 'Europe/Berlin',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#running.add(child);
    const read = { out: '', err: '' };
    child.stdout.on('data', (d: Buffer) => (read.out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (read.err += d.toString()));
    return new Promise<{ code: number | null; out: string; err: string }>((done, failed) => {
      const late = setTimeout(() => {
        this.#wrong.push(`${this.name}: \`${args[0]}\` still runs after 2 minutes: ${read.err}`);
        child.kill('SIGKILL');
      }, 120_000);
      child.on('error', failed);
      child.on('close', (code) => {
        clearTimeout(late);
        this.#running.delete(child);
        done({ code, ...read });
      });
    });
  }

  async start() {
    const r = await this.#run('login', this.line.url, this.person.email);
    if (r.code !== 0) throw new Error(`${this.name}: login failed: ${r.err}`);
  }

  async act(a: Act) {
    const args = await this.#command(a);
    if (!args) throw new Missed('an invitation');
    const r = await this.#run(...args);
    if (r.err.trim()) this.log(`says: ${r.err.trim().slice(0, 300)}`);
    if (r.code === 0 || r.code === null) return;
    if (GONE.test(r.err.trim().replace(/^(ensydo|error): /i, ''))) throw new Missed(r.err.trim());
    if (NETWORK.test(r.err)) return;
    this.log(`\`${args[0]}\` ended with ${r.code}: ${r.err}`);
  }

  async #command(a: Act): Promise<string[] | null> {
    switch (a.do) {
      case 'add': {
        const where = a.parent ? ['--parent', a.parent] : ['--list', a.list];
        const often = a.repeat ? ['--start', 'today', '--repeat', 'daily'] : [];
        return ['add', a.title, ...where, ...often];
      }
      case 'title':
        return ['edit', a.item.id, '--title', a.title];
      case 'line':
        return ['edit', a.item.id, '--append', a.line];
      case 'date':
        return ['edit', a.item.id, '--start', a.date];
      case 'priority':
        return ['edit', a.item.id, '--priority', ['low', 'medium', 'high'][a.priority - 1]!];
      case 'done':
      case 'reopen':
        return [a.do, a.item.id];
      case 'trash':
        return ['rm', a.item.id];
      case 'move':
        return ['edit', a.item.id, '--list', a.list];
      case 'toSection':
        return ['edit', a.item.id, '--section', String(field(a.section, 'name'))];
      case 'comment':
        return ['comment', a.item.id, a.body];
      case 'editComment':
        return [
          'comment',
          String(field(a.comment, 'item')),
          a.body,
          '--edit',
          a.comment.id,
        ];
      case 'attach': {
        const path = join(this.#files, a.name);
        writeFileSync(path, a.bytes);
        return ['attach', a.item.id, path];
      }
      case 'list':
        return ['list', 'add', a.name];
      case 'area':
        return ['area', 'add', a.name];
      case 'section':
        return ['section', 'add', a.list, a.name];
      case 'share':
        return ['share', a.list, a.email, ...(a.role === 'viewer' ? ['--watch'] : [])];
      case 'role':
        return ['role', a.list, a.email, a.role === 'viewer' ? 'watch' : 'edit'];
      case 'remove':
        return ['unshare', a.list, a.email];
      case 'accept': {
        const { out } = await this.#run('invites');
        const id = /^([\w-]{4,})\s+"/m.exec(out)?.[1];
        return id ? ['accept', id] : null;
      }
      default:
        throw new Error(`the CLI can't ${a.do}`);
    }
  }

  async sync() {
    const r = await this.#run('sync');
    return r.code === 0 ? null : r.err || `ended with ${r.code}`;
  }

  async view(): Promise<View> {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(this.#home, 'ensydo.db'), { readOnly: true });
    try {
      db.exec('pragma busy_timeout = 10000');
      const rows = db.prepare('select dirty, pending, data from records').all() as {
        dirty: number;
        pending: number;
        data: string;
      }[];
      const meta = (name: string) =>
        (
          db.prepare('select value from meta where key = ?').get(name) as
            | { value: string }
            | undefined
        )?.value;
      return {
        records: rows.map((r) => ({
          ...(JSON.parse(r.data) as Rec),
          dirty: !!r.dirty,
          pending: r.pending ? true : null,
        })),
        spaces: JSON.parse(meta('spaces') ?? '[]') as Space[],
        rescued: meta('rescued') ?? '',
        purges: JSON.parse(meta('purges') ?? '[]') as View['purges'],
      };
    } finally {
      db.close();
    }
  }

  /** The command that runs is killed, as with Ctrl-C twice or a lost terminal */
  async restart() {
    const all = [...this.#running];
    for (const c of all) c.kill('SIGKILL');
    await Promise.all(
      all.map((c) => (c.exitCode === null ? new Promise((done) => c.once('close', done)) : null)),
    );
  }

  async file(item: string, _id: string, name: string) {
    const out = join(this.#files, `out-${name}`);
    rmSync(out, { force: true });
    const r = await this.#run('file', item, name, '--out', out);
    if (r.code !== 0) this.log(`file ${name}: ${r.err}`);
    return r.code === 0 && existsSync(out) ? readFileSync(out) : null;
  }

  problems = () => this.#wrong.splice(0);
  close = () => this.restart();
}
