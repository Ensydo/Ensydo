/**
 * Search by meaning on this device (n232y15P; plan RDDu4kBq): the model and the index, and what
 * the page does with them.
 *
 * - **Download:** the model isn't in the app. The Android app gets it on Wi-Fi while charging,
 *   the desktop app and desktop browsers right away, phone browsers never by themselves; "Download
 *   now" (Settings › Assist) skips the wait. From where the server says (`InstanceInfo.models`).
 * - **Index:** every task this device has read, its title, description,
 *   checklist and attachments' text (chunks.ts), in the index worker; blocks of it are stored
 *   sealed in the account's index database (db.ts) as they change, and read back at the start.
 * - **Model:** in a worker of its own, started for indexing and searching and ended after
 *   `IDLE_MS` without either (it holds ~270 MB).
 * - Progress is silent: only Settings › Assist and /dev/meaning show it.
 */
import { untrack } from 'svelte';
import { app } from '../app.svelte';
import { keyring } from '../local-key';
import { isDesktop, isNative } from '../native/platform';
import { modelBase } from './base';
import type { Workspace } from '../workspace/workspace.svelte';
import { textsOf } from './chunks';
import { MeaningDb } from './db';
import type { EmbedProgress, EmbedRequest, EmbedResponse } from './embed.worker';
import type { IndexRequest, IndexResponse } from './index.worker';
import type { MeaningHit } from './index-store';
import { MODEL, downloadSize } from './model';
import { meaningOn } from './setting';
import { MEANING_RULES } from './rules';

type MeaningStatus =
  /** Turned off, or not started (no account open) */
  | 'off'
  /** This server offers no model */
  | 'unavailable'
  /** Not downloaded, and not downloading by itself here (a phone browser, or waiting for Wi-Fi) */
  | 'absent'
  | 'downloading'
  | 'indexing'
  | 'ready'
  | 'failed';

/** The model goes after this long without indexing or a search */
const IDLE_MS = 2 * 60_000;
/** Changes wait this long before they're indexed (typing a title is many changes) */
const SETTLE_MS = 1500;
/** Tasks embedded per round between flushes */
const ROUND = 8;
/** The longest a slice of the main thread's work runs before the page gets its turn (ms) */
const SLICE_MS = 8;
/** Blocks written at most this often while indexing */
const FLUSH_MS = 3000;

type Pending<T> = { resolve: (v: T) => void; reject: (e: Error) => void };
/** A request without its number (over each kind of request: Omit over a union merges them) */
type Ask<R> = R extends unknown ? Omit<R, 'id'> : never;

/** A worker spoken to with numbered requests */
class Channel<Req extends { id: number }, Res extends { id: number }, Other = never> {
  private w: Worker | null = null;
  private n = 0;
  private waiting = new Map<number, Pending<Res>>();
  constructor(
    private readonly make: () => Worker,
    private readonly onOther?: (r: Other) => void,
  ) {}
  get alive() {
    return !!this.w;
  }
  private start(): Worker {
    const w = this.make();
    w.onmessage = (e: MessageEvent<Res | Other>) => {
      const p = this.waiting.get((e.data as Res).id);
      if (!p) return this.onOther?.(e.data as Other);
      this.waiting.delete((e.data as Res).id);
      p.resolve(e.data as Res);
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      this.end('The worker failed');
    };
    return w;
  }
  ask(r: Ask<Req>, transfer: Transferable[] = []): Promise<Res> {
    this.w ??= this.start();
    const id = ++this.n;
    return new Promise<Res>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.w!.postMessage({ ...r, id } as unknown as Req, transfer);
    });
  }
  end(why = 'Stopped') {
    this.w?.terminate();
    this.w = null;
    for (const p of this.waiting.values()) p.reject(new Error(why));
    this.waiting.clear();
  }
}

export function ok<R extends { ok: boolean }>(r: R): Extract<R, { ok: true }> {
  if (!r.ok) {
    const f = r as unknown as { message: string; code?: string };
    throw Object.assign(new Error(f.message), { code: f.code });
  }
  return r as Extract<R, { ok: true }>;
}

/** A phone or tablet's browser: never downloads 74 MB by itself (RDDu4kBq) */
const phoneBrowser = () =>
  !isNative &&
  !isDesktop &&
  typeof matchMedia === 'function' &&
  matchMedia('(pointer: coarse)').matches;

interface Battery extends EventTarget {
  charging: boolean;
}
type Connection = EventTarget & { type?: string };
const connection = (): Connection | undefined =>
  (navigator as Navigator & { connection?: Connection }).connection;

/** Whether this device may download the model by itself now (RDDu4kBq "Download") */
async function mayDownloadNow(): Promise<boolean> {
  if (isDesktop) return true;
  if (isNative) {
    const type = connection()?.type;
    if (type !== 'wifi' && type !== 'ethernet') return false;
    const getBattery = (navigator as Navigator & { getBattery?: () => Promise<Battery> })
      .getBattery;
    if (!getBattery) return false;
    return (await getBattery.call(navigator)).charging;
  }
  return !phoneBrowser();
}

/** The model's worker (also /dev/meaning's), with its download progress to `progress` */
export const embedChannel = (progress: (p: { done: number; total: number }) => void) =>
  new Channel<EmbedRequest, EmbedResponse, EmbedProgress>(
    // (Vite's worker URL, not state)
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    () => new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' }),
    (r) => progress(r.progress),
  );

class Meaning {
  status = $state<MeaningStatus>('off');
  /** Bytes downloaded of `total` */
  download = $state({ done: 0, total: downloadSize() });
  /** Tasks indexed of the tasks there are */
  indexed = $state({ done: 0, total: 0 });
  error = $state<string | null>(null);
  /** What the last model load took and how many threads it runs on (/dev/meaning) */
  load = $state<{ ms: number; threads: number } | null>(null);

  /** Whether a search can find related tasks now: the model is here and something is indexed */
  get searchable(): boolean {
    return (this.status === 'ready' || this.status === 'indexing') && this.indexed.done > 0;
  }

  private base: string | null = null;
  private store: MeaningDb | null = null;
  private ws: Workspace | null = null;
  private run = 0;
  private hasModel = false;
  private queue = new Set<string>();
  private working = false;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private lastFlush = 0;
  private loading: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private unwatch: (() => void) | null = null;
  /** The index read and the model looked for (not the download): a search waits for it */
  private started: Promise<void> | null = null;
  private opened: (() => void) | null = null;

  private embed = embedChannel((p) => (this.download = p));
  private index = new Channel<IndexRequest, IndexResponse>(
    () => new Worker(new URL('./index.worker.ts', import.meta.url), { type: 'module' }),
  );

  /** Starts for the open account's workspace; the returned function stops it */
  attach(ws: Workspace): () => void {
    const run = ++this.run;
    this.ws = ws;
    this.started = new Promise<void>((resolve) => (this.opened = resolve));
    void this.begin(run)
      .catch((e: unknown) => this.fail(run, e))
      .finally(() => this.opened?.());
    return () => {
      if (this.run !== run) return;
      this.run++;
      this.stop();
    };
  }

  private fail(run: number, e: unknown) {
    if (run !== this.run) return;
    this.status = 'failed';
    this.error = e instanceof Error ? e.message : String(e);
  }

  private stop() {
    this.unwatch?.();
    this.unwatch = null;
    clearTimeout(this.settle);
    clearTimeout(this.idle);
    this.wake?.();
    this.wake = null;
    this.embed.end();
    this.index.end();
    this.loading = null;
    this.queue.clear();
    this.ws = null;
    this.store?.close();
    this.store = null;
    this.now = false;
    this.opened?.();
    this.opened = null;
    this.started = null;
    this.status = 'off';
    this.error = null;
  }

  private async begin(run: number) {
    if (!meaningOn.current) return;
    const db = app.db;
    if (!db) return;
    // The index first: searches work with what's indexed even before the model is here.
    const store = (this.store = new MeaningDb(db.name));
    const sealer = keyring(db).now() ?? (await keyring(db).get());
    const rows = await store.blocks.toArray();
    if (run !== this.run) return;
    const opened = ok(
      await this.index.ask(
        { t: 'open', key: sealer.k, model: MODEL.id, dims: MODEL.dims, rows },
        rows.map((r) => r.s.buffer),
      ),
    );
    if (opened.drop?.length) await store.blocks.bulkDelete(opened.drop);
    this.indexed = { done: opened.count ?? 0, total: opened.count ?? 0 };
    this.hasModel = !!ok(await this.embed.ask({ t: 'have' })).have;
    this.embed.end();
    this.opened?.();
    if (run !== this.run) return;
    if (!this.hasModel) {
      // Local mode sends the server nothing by itself (local.spec): "Download now" asks it.
      if (app.local && !this.now) {
        this.status = 'absent';
        await new Promise<void>((resolve) => (this.wake = resolve));
        this.wake = null;
        if (run !== this.run) return;
      }
      this.base = await this.whereFrom(run);
      if (run !== this.run) return;
      if (!this.base) {
        this.status = 'unavailable';
        return;
      }
      this.status = 'absent';
      await this.waitForDownload(run);
      if (run !== this.run || !this.hasModel) return;
    }
    this.status = 'indexing';
    this.watch(run);
  }

  /** Where the model comes from; while the server can't be asked, again when back online */
  private async whereFrom(run: number): Promise<string | null> {
    for (;;) {
      const base = await modelBase();
      if (base !== undefined || run !== this.run) return base ?? null;
      this.status = 'unavailable';
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        addEventListener('online', () => resolve(), { once: true });
      });
      this.wake = null;
    }
  }

  /** Waits until the model may come by itself (or "Download now"), then downloads it */
  private async waitForDownload(run: number) {
    while (!this.now && !(await mayDownloadNow())) {
      // A change of network or power, "Download now", or a while asks again.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, 5 * 60_000);
        const c = connection();
        let battery: Battery | undefined;
        let over = false;
        function done() {
          over = true;
          clearTimeout(timer);
          c?.removeEventListener('change', done);
          battery?.removeEventListener('chargingchange', done);
          resolve();
        }
        this.wake = done;
        c?.addEventListener('change', done);
        void (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery
          ?.call(navigator)
          .then((b) => {
            if (over) return;
            battery = b;
            b.addEventListener('chargingchange', done);
          });
      });
      this.wake = null;
      if (run !== this.run) return;
    }
    await this.fetchModel(run);
  }

  private now = false;

  /**
   * "Download now": skips the wait for Wi-Fi and power, or a phone browser's asking. After a
   * failure it tries again: the download, or the model's load and the indexing.
   */
  downloadNow() {
    if (this.status === 'downloading' || !this.ws) return;
    this.now = true;
    if (this.wake) return this.wake();
    const run = this.run;
    if (this.hasModel) {
      if (this.status !== 'failed') return;
      this.error = null;
      this.status = 'indexing';
      if (!this.unwatch) this.watch(run);
      else void this.diff(run).catch((e: unknown) => this.fail(run, e));
      return;
    }
    if (!this.base) return;
    void this.fetchModel(run)
      .then(() => {
        if (run !== this.run || !this.hasModel) return;
        this.status = 'indexing';
        this.watch(run);
      })
      .catch((e: unknown) => this.fail(run, e));
  }

  /** Removes the downloaded model from this device (Settings › Assist, with search by meaning off) */
  async forget(): Promise<void> {
    const ch = embedChannel(() => {});
    try {
      ok(await ch.ask({ t: 'forget' }));
    } finally {
      ch.end();
    }
  }

  /** Whether the model is on this device */
  async present(): Promise<boolean> {
    const ch = embedChannel(() => {});
    try {
      return !!ok(await ch.ask({ t: 'have' })).have;
    } finally {
      ch.end();
    }
  }

  private async fetchModel(run: number) {
    if (!this.base) return;
    this.status = 'downloading';
    this.error = null;
    try {
      ok(await this.embed.ask({ t: 'download', base: this.base }));
      this.hasModel = true;
    } finally {
      this.now = false;
      if (run === this.run && !this.hasModel) this.status = 'absent';
    }
  }

  /** Indexes what changes, a while after it changed */
  private watch(run: number) {
    const ws = this.ws!;
    const changed = () => {
      clearTimeout(this.settle);
      this.settle = setTimeout(
        () => void this.diff(run).catch((e) => this.fail(run, e)),
        SETTLE_MS,
      );
    };
    // The view is replaced on every change (data.svelte.ts): an effect follows it.
    this.unwatch = $effect.root(() => {
      $effect(() => {
        void ws.data.view;
        if (run === this.run) changed();
      });
    });
    changed();
  }

  /**
   * The tasks there are, against what the index has: what's new or changed is queued. Their
   * texts are worked out in slices between frames (a big account's first time is a long task
   * otherwise). Tasks missing from the view leave the index only once everything was read
   * (`data.complete`): before, tasks completed long ago just aren't read yet.
   */
  private async diff(run: number) {
    const data = this.ws?.data;
    const view = data?.view;
    if (!data || !view || run !== this.run) return;
    const tasks = view.lists.flatMap((l) => [...l.open, ...l.done]);
    const items: [string, string][] = [];
    let until = performance.now() + SLICE_MS;
    for (const t of tasks) {
      items.push([t.id, textsOf(t).key]);
      if (performance.now() > until) {
        await new Promise((r) => setTimeout(r, 0));
        if (run !== this.run || data.view !== view) return;
        until = performance.now() + SLICE_MS;
      }
    }
    const r = ok(await this.index.ask({ t: 'diff', items, prune: data.complete }));
    if (run !== this.run) return;
    this.queue = new Set(r.need);
    this.indexed = { done: items.length - this.queue.size, total: items.length };
    if (!this.queue.size) await this.flush();
    void this.work(run).catch((e) => this.fail(run, e));
  }

  /** Tasks' texts by ID */
  private texts(ids: string[]): { id: string; key: string; texts: string[] }[] {
    const view = this.ws?.data.view;
    if (!view) return [];
    const want = new Set(ids);
    const out: { id: string; key: string; texts: string[] }[] = [];
    for (const l of view.lists)
      for (const t of [...l.open, ...l.done])
        if (want.has(t.id)) out.push({ id: t.id, ...textsOf(t) });
    return out;
  }

  private async ready() {
    clearTimeout(this.idle);
    this.loading ??= (async () => {
      const r = ok(await this.embed.ask({ t: 'load' }));
      if (r.ms) this.load = { ms: r.ms, threads: r.threads ?? 1 };
    })();
    try {
      await this.loading;
    } catch (e) {
      this.loading = null;
      throw e;
    }
  }

  private idleLater() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.working) return;
      this.embed.end();
      this.loading = null;
    }, IDLE_MS);
  }

  private async work(run: number) {
    if (this.working || !this.hasModel) return;
    this.working = true;
    try {
      while (this.queue.size && run === this.run) {
        this.status = 'indexing';
        await this.ready();
        const batch = this.texts([...this.queue].slice(0, ROUND));
        for (const id of [...this.queue].slice(0, ROUND)) this.queue.delete(id);
        const items: { id: string; key: string; vecs: Float32Array[] }[] = [];
        for (const it of batch) {
          const r = ok(await this.embed.ask({ t: 'embed', texts: it.texts }));
          items.push({ id: it.id, key: it.key, vecs: r.vecs! });
        }
        if (run !== this.run) return;
        ok(await this.index.ask({ t: 'put', items }));
        this.indexed = {
          done: Math.min(this.indexed.total, this.indexed.total - this.queue.size),
          total: this.indexed.total,
        };
        if (Date.now() - this.lastFlush > FLUSH_MS) await this.flush();
      }
      await this.flush();
      if (run === this.run) this.status = 'ready';
    } finally {
      this.working = false;
      this.idleLater();
    }
  }

  /** Writes the blocks that changed */
  private async flush() {
    const store = this.store;
    if (!store) return;
    this.lastFlush = Date.now();
    const r = ok(await this.index.ask({ t: 'flush' }));
    if (!r.put?.length && !r.drop?.length) return;
    await store.transaction('rw', store.blocks, async () => {
      // A few rows per put: a block is up to ~200 KB.
      for (const row of r.put ?? []) await store.blocks.put(row);
      if (r.drop?.length) await store.blocks.bulkDelete(r.drop);
    });
  }

  /** The model loaded, before a search needs it (search opened) */
  warm() {
    if (!this.hasModel || this.status === 'off') return;
    void this.ready()
      .then(() => this.idleLater())
      .catch(() => {});
  }

  /**
   * Tasks related to `text`, best first, with the row each matched by (chunks.ts taskPieces);
   * none while there's no index or model. Picked by rules.ts.
   */
  async search(text: string, k = 30): Promise<MeaningHit[]> {
    // Right after the app started, the index may still be opening.
    await this.started;
    if (!this.hasModel || this.status === 'off' || !this.indexed.done) return [];
    await this.ready();
    const q = ok(await this.embed.ask({ t: 'embed', texts: [text] })).vecs![0]!;
    this.idleLater();
    const { lift, spread, floor, drop } = MEANING_RULES;
    const r = ok(await this.index.ask({ t: 'search', query: q, lift, spread, floor, drop, k }));
    return r.hits ?? [];
  }
}

export const meaning = new Meaning();

/**
 * MainApp: search by meaning follows the open account: started when it's on (Settings › Assist),
 * again when the account's database is opened anew (a login after the session ran out). The
 * returned function stops it.
 */
export function followMeaning(ws: Workspace): () => void {
  return $effect.root(() => {
    $effect(() => {
      if (!app.db || !meaningOn.current) return;
      // (What the start reads isn't what it follows: only the database and the setting above.)
      return untrack(() => meaning.attach(ws));
    });
  });
}
