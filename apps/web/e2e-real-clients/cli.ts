import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ours } from './children';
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
const CLOCK = pathToFileURL(join(import.meta.dirname, 'clock.ts')).href;

interface Ran {
  args: string[];
  code: number | null;
  signal: string | null;
  /** By the test */
  killed: boolean;
  out: string;
  err: string;
}

/** What the CLI says when what it was asked for isn't there (any more), or isn't allowed */
const GONE =
  /^(No (task|list|list or area|area|invitation|section) |No comment|".*" matches|.*can only (read|watch)|.*only (the|its) owner|.*isn't in|.*already|.*not a member|.*is a note|.*may not|.*read-only|.*is in the trash)/i;
/** What it says when the connection failed */
const NETWORK =
  /fetch failed|couldn't reach|can't reach|network|ECONN|socket|terminated|503|unavailable|timed? ?out|other side closed|offline|connection/i;

/** What else it rightly says no to: `ensydo: ` and one of these. Anything else is a fault. */
const REFUSED: Partial<Record<Kind, RegExp>> = {
  // (Somebody who's in it already or invited; it says so in numbers.)
  share: /^(POST \/spaces\/\S+\/shares: HTTP (403|404|409)$|Only a list with routines and nothing)/,
  role: /^(PUT \/spaces\/\S+: HTTP (403|404|409)$|Only a list with routines and nothing|\S+ isn't a member of )/,
  remove: /^(DELETE \/spaces\/\S+: HTTP (403|404)$|\S+ isn't a member of )/,
  handOver:
    /^((GET|POST) \/spaces\/\S+\/owner: HTTP (403|404|409)$|The list does not name the one it would be|\S+ isn't a member of )/,
  // (Asked twice, or taken back meanwhile.)
  accept: /^accept: 404$/,
  // (The upload's answer was lost: sent again, it's there already. Nothing is attached, and it says
  // so.)
  attach: /^f\d+-\S+: HTTP (403|404|409)$/,
};
/** Out of the list since: any command that asks who's in it */
const OUT = /^GET \/spaces\/\S+\/members: HTTP (403|404)$/;

/** The CLI as people have it: one process a command, on a home folder of its own */
export class Cli implements Device {
  readonly #home: string;
  readonly #files: string;
  readonly #wrong: string[] = [];
  readonly #running = new Set<ChildProcess>();
  /** Ended by the test */
  readonly #killed = new WeakSet<ChildProcess>();
  readonly can: ReadonlySet<Kind> = new Set<Kind>([
    ...([
      'add',
      'quickAdd',
      'handOver',
      'title',
      'line',
      'date',
      'priority',
      'done',
      'reopen',
      'trash',
      'move',
    ] as const),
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
    const child = ours(
      spawn(process.execPath, ['--import', CLOCK, CLI, ...args], {
        env: {
          PATH: process.env.PATH,
          HOME: this.#home,
          ENSYDO_HOME: this.#home,
          ENSYDO_PASSWORD: this.person.password,
          CLOCK_OFF: String(this.off),
          TZ: 'Europe/Berlin',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    );
    this.#running.add(child);
    const read = { out: '', err: '' };
    child.stdout.on('data', (d: Buffer) => (read.out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (read.err += d.toString()));
    return new Promise<Ran>((done, failed) => {
      const late = setTimeout(() => {
        this.#wrong.push(`${this.name}: \`${args[0]}\` still runs after 2 minutes: ${read.err}`);
        this.#killed.add(child);
        child.kill('SIGKILL');
      }, 120_000);
      child.on('error', failed);
      child.on('close', (code, signal) => {
        clearTimeout(late);
        this.#running.delete(child);
        done({ args, code, signal, killed: this.#killed.has(child), ...read });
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
    if (r.code === 0 || r.killed) return;
    const why = this.#why(r, a.do);
    // (Not connected, it's written here, or was sent: what the device holds tells. Quick add says
    // that it wasn't done.)
    if (why !== 'network' || a.do === 'quickAdd') throw new Missed(r.err.trim());
  }

  /** Why a command failed; noted as wrong when it's nothing it should say */
  #why(r: Ran, act?: Kind): 'network' | 'refused' | 'wrong' {
    // (Before it, it may tell what it does with changes of a list it's out of.)
    const said = /^(?:ensydo|error): (.*)$/im.exec(r.err.trim().split('\n').at(-1) ?? '')?.[1];
    if (r.code !== null && said !== undefined) {
      if (NETWORK.test(said)) return 'network';
      if (GONE.test(said) || OUT.test(said)) return 'refused';
      if (act && REFUSED[act]?.test(said)) return 'refused';
      // (Handed over: it says so and adds nothing until an app has made a new one.)
      if (act === 'quickAdd' && said.startsWith('No Inbox yet; give --list')) return 'refused';
    }
    this.#wrong.push(
      `${this.name}: \`${r.args[0]}\` ended with ${r.code ?? r.signal}: ${r.err.slice(-1500)}`,
    );
    return 'wrong';
  }

  async #command(a: Act): Promise<string[] | null> {
    switch (a.do) {
      case 'add': {
        const where = a.parent ? ['--parent', a.parent] : ['--list', a.list];
        const often = a.repeat ? ['--start', 'today', '--repeat', 'daily'] : [];
        return ['add', a.title, ...where, ...often];
      }
      case 'quickAdd':
        return ['add', a.title];
      case 'handOver':
        return ['owner', a.list, a.email];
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
        return ['comment', String(field(a.comment, 'item')), a.body, '--edit', a.comment.id];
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
        const r = await this.#run('invites');
        if (r.code !== 0 && !r.killed) this.#why(r);
        const id = /^([\w-]{4,})\s+"/m.exec(r.out)?.[1];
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
            { value: string } | undefined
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

  async inbox() {
    const r = await this.#run('lists', '--json');
    if (r.code !== 0) {
      if (!r.killed) this.#why(r);
      throw new Missed(r.err);
    }
    return (JSON.parse(r.out) as { id: string; inbox: boolean }[]).find((l) => l.inbox)?.id ?? null;
  }

  /** The command that runs is killed, as with Ctrl-C twice or a lost terminal */
  async restart() {
    const all = [...this.#running];
    for (const c of all) {
      this.#killed.add(c);
      c.kill('SIGKILL');
    }
    await Promise.all(
      all.map((c) => (c.exitCode === null ? new Promise((done) => c.once('close', done)) : null)),
    );
    // A lock whose holder was killed before it wrote its name goes by its age. Only the CLI's own
    // clock is off here, the files' times aren't, as they'd be on a computer whose clock is off.
    const lock = join(this.#home, 'lock');
    if (!all.length || !existsSync(lock) || existsSync(join(lock, 'pid'))) return;
    const made = new Date(Date.now() + this.off);
    utimesSync(lock, made, made);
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
