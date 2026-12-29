import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ours } from './children';
import { Missed } from './device';
import { sleep } from './random';
import { BUILD } from './server';

type Json = Record<string, unknown>;
interface Effect extends Json {
  effect: string;
  op?: string;
  method?: string;
  path?: string;
  headers?: [string, string][];
  anonymous?: boolean;
  file?: string;
  ms?: number;
}
interface Out extends Json {
  out: 'request' | 'note' | 'reply' | 'idle';
  id?: number;
  effect?: Effect;
  ask?: number;
  heard?: number;
  value?: unknown;
}

/**
 * A phone's app without its screen: `core_device` (crates/ensydo-core-uniffi/examples), which is
 * the native apps' core and store. This is the rest of the shell: the network and the clock.
 */
export class CoreProcess {
  #child: ChildProcess | undefined;
  #read = Buffer.alloc(0);
  #ask = 0;
  readonly #replies = new Map<
    number,
    { got: (r: { value: unknown; bytes: Buffer }) => void; ended: (why: Error) => void }
  >();
  readonly #requests = new Set<AbortController>();
  #network = 0;
  #busy = false;
  #told = 0;
  #errors = '';
  token: string | undefined;
  /** What the core said (notifications), the newest last */
  readonly notes: Effect[] = [];
  onNote: (e: Effect) => void = () => {};
  /** It ended by itself */
  crashed: string | undefined;

  constructor(
    readonly dir: string,
    readonly url: string,
    readonly now: () => number,
  ) {
    mkdirSync(dir, { recursive: true });
    const key = join(dir, 'key');
    if (!existsSync(key)) writeFileSync(key, randomBytes(32).toString('base64'));
  }

  start() {
    const child = ours(
      spawn(join(BUILD, 'examples/core_device'), [this.dir], { stdio: ['pipe', 'pipe', 'pipe'] }),
    );
    this.#child = child;
    this.#read = Buffer.alloc(0);
    this.#busy = true;
    this.#told = 0;
    this.#errors = '';
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d: Buffer) => (this.#errors += d.toString()));
    child.stdout.on('data', (d: Buffer) => {
      if (this.#child === child) this.#take(d);
    });
    child.on('exit', (code, signal) => {
      if (this.#child !== child) return;
      this.crashed = `${code ?? signal}: ${this.#errors.slice(-3000)}`;
      this.#nobodyAnswers(new Error(`the core ended: ${this.crashed}`));
    });
  }

  /** As the system kills an app: at once, wherever it is */
  kill() {
    const child = this.#child;
    this.#child = undefined;
    child?.kill('SIGKILL');
    for (const r of this.#requests) r.abort();
    this.#requests.clear();
    this.#network = 0;
    // (Nobody answers these any more: not a core that hangs.)
    this.#nobodyAnswers(new Missed('the app was closed'));
    return child && child.exitCode === null && child.signalCode === null
      ? new Promise((done) => child.once('exit', done))
      : undefined;
  }

  #nobodyAnswers(why: Error) {
    for (const r of this.#replies.values()) r.ended(why);
    this.#replies.clear();
  }

  #tell(message: Json, bytes: Uint8Array = Buffer.alloc(0)) {
    const child = this.#child;
    if (!child) return;
    this.#busy = true;
    this.#told++;
    child.stdin!.write(
      Buffer.concat([Buffer.from(`${JSON.stringify({ ...message, len: bytes.length })}\n`), bytes]),
    );
  }

  #take(data: Buffer) {
    this.#read = Buffer.concat([this.#read, data]);
    for (;;) {
      const end = this.#read.indexOf(10);
      if (end < 0) return;
      const m = JSON.parse(this.#read.toString('utf8', 0, end)) as Out & { len: number };
      if (this.#read.length < end + 1 + m.len) return;
      const bytes = Buffer.from(this.#read.subarray(end + 1, end + 1 + m.len));
      this.#read = this.#read.subarray(end + 1 + m.len);
      if (m.out === 'request') void this.#serve(m.id!, m.effect!, bytes);
      else if (m.out === 'note') {
        this.notes.push(m.effect!);
        this.onNote(m.effect!);
      } else if (m.out === 'idle') this.#busy = m.heard !== this.#told;
      else {
        this.#replies.get(m.ask!)?.got({ value: m.value, bytes });
        this.#replies.delete(m.ask!);
      }
    }
  }

  async #serve(id: number, e: Effect, body: Buffer) {
    const child = this.#child;
    const answer = (a: Json, bytes?: Uint8Array) => {
      if (this.#child === child) this.#tell({ do: 'answer', id, answer: a }, bytes);
    };
    if (e.op === 'wait') {
      await sleep(e.ms!);
      return answer({ answer: 'done' });
    }
    const stop = new AbortController();
    this.#requests.add(stop);
    this.#network++;
    try {
      const headers = new Headers(e.headers);
      if (!e.anonymous && this.token && !headers.has('authorization'))
        headers.set('authorization', `Bearer ${this.token}`);
      const method = (e.method ?? 'GET').toUpperCase();
      const res = await fetch(`${this.url}/api${e.path}`, {
        method,
        headers,
        redirect: 'manual',
        signal: stop.signal,
        ...(body.length ? { body: new Uint8Array(body) } : {}),
      });
      const got = new Uint8Array(await res.arrayBuffer());
      if (e.op === 'download' && res.ok) {
        if (this.#child === child)
          this.#tell({ do: 'downloaded', id, file: e.file, status: res.status }, got);
      } else
        answer({ answer: 'response', status: res.status, body: { $bytes: [0, got.length] } }, got);
    } catch (err) {
      answer({ answer: 'failed', message: String(err) });
    } finally {
      if (this.#requests.delete(stop)) this.#network--;
    }
  }

  event(feature: string, event: string, fields: Json = {}) {
    this.#tell({ do: 'event', event: { feature, event, now: this.now(), ...fields } });
  }

  async #asked(message: Json) {
    if (this.crashed) throw new Error(`the core ended: ${this.crashed}`);
    if (!this.#child) throw new Missed('the app is closed');
    const ask = ++this.#ask;
    return new Promise<{ value: unknown; bytes: Buffer }>((done, failed) => {
      const late = setTimeout(
        () =>
          failed(
            new Error(
              `the core didn't answer ${JSON.stringify(message)}: ${this.crashed ?? 'it runs'}`,
            ),
          ),
        60_000,
      );
      this.#replies.set(ask, {
        got: (r) => (clearTimeout(late), done(r)),
        ended: (why) => (clearTimeout(late), failed(why)),
      });
      this.#tell({ ...message, ask });
    });
  }
  records = async () =>
    ((await this.#asked({ do: 'records' })).value as { records: Json[] }).records;
  meta = async (name: string) =>
    ((await this.#asked({ do: 'meta', name })).value as { value: string | null }).value;
  screen = async <T>(key: Json) => (await this.#asked({ do: 'screen', key })).value as T | null;
  readFile = async (name: string) => (await this.#asked({ do: 'read', name })).bytes;
  file = (name: string, bytes: Uint8Array) => this.#tell({ do: 'file', name }, bytes);

  /** A flow's own `done`, after `event` started it */
  async call<T = Json>(feature: string, event: string, fields: Json = {}, wait = 90_000) {
    const from = this.notes.length;
    const child = this.#child;
    this.event(feature, event, fields);
    const end = Date.now() + wait;
    while (Date.now() < end) {
      const done = this.notes
        .slice(from)
        .find((n) => n.effect === feature && n.op === 'done' && callOf(n) === event);
      if (done) return done as Json as T;
      if (this.crashed) throw new Error(`the core ended: ${this.crashed}`);
      if (this.#child !== child) return null;
      await sleep(10);
    }
    return null;
  }

  /** Until the device has done what it can without the network's answers */
  async still(wait = 60_000) {
    const end = Date.now() + wait;
    for (let still = 0; still < 2;) {
      if (this.crashed) throw new Error(`the core ended: ${this.crashed}`);
      if (Date.now() > end) throw new Error('the core is still busy after a minute');
      still = this.#busy ? 0 : still + 1;
      await sleep(5);
    }
  }

  /** Until nothing is left to do, on the device or the network */
  async quiet(wait = 60_000) {
    const end = Date.now() + wait;
    for (let still = 0; still < 3;) {
      if (this.crashed) throw new Error(`the core ended: ${this.crashed}`);
      if (Date.now() > end) return false;
      still = this.#busy || this.#network ? 0 : still + 1;
      await sleep(15);
    }
    return true;
  }
}

/** The event a `done` answers: its call is a name, or an object with one */
function callOf(n: Json): string {
  const c = n.call;
  if (typeof c === 'string') return c;
  return String((c as Json | undefined)?.call ?? (c as Json | undefined)?.event ?? '');
}
