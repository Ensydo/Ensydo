import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ensydo/kernel';
import type { EmbedRequest } from './embed.worker';
import type { IndexRequest } from './index.worker';
import type { MeaningRow } from './index-store';

// Search by meaning's controller (meaning.svelte.ts) with both workers faked: when it starts,
// downloads, indexes, ends the model and stops. Svelte's client build (vitest project `client`), so
// its effect follows the view as in the app.

const t = vi.hoisted(() => ({
  db: null as { name: string } | null,
  native: false,
  desktop: false,
  base: 'https://models.example/' as string | null | undefined,
  local: false,
  /** Times the server was asked where the model is */
  baseAsked: 0,
}));
vi.mock('../app.svelte', () => ({
  app: {
    get db() {
      return t.db;
    },
    get local() {
      return t.local;
    },
  },
}));
vi.mock('../local-key', () => ({
  keyring: () => ({ now: () => ({ k: 'key' }), get: async () => ({ k: 'key' }) }),
}));
vi.mock('../native/platform', () => ({
  get isNative() {
    return t.native;
  },
  get isDesktop() {
    return t.desktop;
  },
}));
vi.mock('./base', () => ({
  modelBase: async () => {
    t.baseAsked++;
    return t.base;
  },
}));
vi.mock('./setting', () => ({ meaningOn: { current: true } }));

/** What the fake workers saw and hold */
const w = {
  /** The model is on this device (the embed worker's cache) */
  present: false,
  /** Every request to either worker, as `<worker>:<t>` */
  asked: [] as string[],
  /** Live workers by kind */
  alive: { embed: 0, index: 0 },
  /** Downloads wait for this (a pending one is resolved by `finishDownload`) */
  hold: false,
  finishDownload: null as (() => void) | null,
  /** The texts embedded, in order */
  embedded: [] as string[],
  failDownload: false,
};

/** The index worker's fake: task ID → texts key, sealed as one JSON row */
function indexAnswer(r: IndexRequest, state: { keys: Map<string, string>; dirty: boolean }) {
  switch (r.t) {
    case 'open': {
      for (const row of r.rows)
        for (const [id, key] of JSON.parse(new TextDecoder().decode(row.s)) as [string, string][])
          state.keys.set(id, key);
      return { count: state.keys.size };
    }
    case 'diff': {
      const want = new Map(r.items);
      if (r.prune)
        for (const id of [...state.keys.keys()])
          if (!want.has(id)) {
            state.keys.delete(id);
            state.dirty = true;
          }
      return { need: r.items.filter(([id, key]) => state.keys.get(id) !== key).map(([id]) => id) };
    }
    case 'put':
      for (const it of r.items) state.keys.set(it.id, it.key);
      state.dirty = true;
      return {};
    case 'flush': {
      if (!state.dirty) return {};
      state.dirty = false;
      const row: MeaningRow = {
        id: 'all',
        s: new TextEncoder().encode(JSON.stringify([...state.keys])),
      };
      return { put: [row] };
    }
    case 'search':
      return { hits: [...state.keys.keys()].map((id, i) => ({ id, score: 1 - i / 10 })) };
    default:
      return {};
  }
}

async function embedAnswer(r: EmbedRequest, post: (m: unknown) => void) {
  switch (r.t) {
    case 'have':
      return { have: w.present };
    case 'download':
      post({ id: -1, progress: { done: 10, total: 20 } });
      if (w.failDownload) return { fail: 'The download failed' };
      if (w.hold) await new Promise<void>((resolve) => (w.finishDownload = resolve));
      w.present = true;
      return {};
    case 'load':
      return w.present ? { ms: 5, threads: 1 } : null;
    case 'embed':
      w.embedded.push(...r.texts);
      return { vecs: r.texts.map(() => new Float32Array(4)) };
    case 'forget':
      w.present = false;
      return {};
  }
}

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  private readonly kind: 'embed' | 'index';
  private ended = false;
  private state = { keys: new Map<string, string>(), dirty: false };
  constructor(url: URL) {
    this.kind = url.href.includes('embed.worker') ? 'embed' : 'index';
    w.alive[this.kind]++;
  }
  postMessage(r: EmbedRequest | IndexRequest) {
    w.asked.push(`${this.kind}:${r.t}`);
    const post = (m: unknown) => queueMicrotask(() => !this.ended && this.onmessage?.({ data: m }));
    void (async () => {
      const a =
        this.kind === 'embed'
          ? await embedAnswer(r as EmbedRequest, post)
          : indexAnswer(r as IndexRequest, this.state);
      const fail = !a ? 'The model is not on this device' : 'fail' in a ? a.fail : null;
      post(fail ? { id: r.id, ok: false, message: fail } : { id: r.id, ok: true, ...a });
    })();
  }
  terminate() {
    if (this.ended) return;
    this.ended = true;
    w.alive[this.kind]--;
  }
}

/** A task as chunks.ts reads it */
const task = (id: string, title: string) =>
  ({ id, title, body: '', checklist: [], attachments: [], comments: [] }) as unknown as Task;

/** The open account's workspace: `ws.data.view` changes as in the app */
function workspace(tasks: Task[]) {
  const data = $state({ view: { lists: [{ open: tasks, done: [] as Task[] }] }, complete: true });
  return {
    data,
    ws: { data } as unknown as import('../workspace/workspace.svelte').Workspace,
    set(next: Task[]) {
      data.view = { lists: [{ open: next, done: [] }] };
    },
  };
}

let n = 0;
/** A fresh account database's name (the index's own database is `<name>-meaning`) */
const account = () => (t.db = { name: `meaning-test-${++n}` });

const { meaning } = await import('./meaning.svelte');
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Long enough for the indexing that follows a change (SETTLE_MS) and its rounds */
const indexed = () => settle(2000);

let stop: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  // Vite writes the workers' URLs against the page's
  vi.stubGlobal('self', { location: new URL('http://localhost/') });
  vi.stubGlobal('navigator', {});
  Object.assign(w, {
    present: true,
    asked: [],
    hold: false,
    finishDownload: null,
    embedded: [],
    failDownload: false,
  });
  Object.assign(t, { native: false, desktop: false, base: 'https://models.example/' });
  account();
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('search by meaning on this device', () => {
  it('indexes the tasks there are, then a task that changes, and finds them', async () => {
    const { ws, set } = workspace([task('a', 'Buy milk'), task('b', 'Call the dentist')]);
    stop = meaning.attach(ws);
    await indexed();
    expect(meaning.status).toBe('ready');
    expect(meaning.indexed).toEqual({ done: 2, total: 2 });
    expect(w.embedded).toEqual(['Buy milk', 'Call the dentist']);

    set([task('a', 'Buy oat milk'), task('b', 'Call the dentist')]);
    await indexed();
    // Only the changed task, once, however often the view changed meanwhile
    expect(w.embedded.slice(2)).toEqual(['Buy oat milk']);

    const hits = await meaning.search('milk');
    expect(hits.map((h) => h.id)).toEqual(['a', 'b']);
    expect(w.embedded.at(-1)).toBe('milk');
  });

  it('reads the stored index back at the next start and embeds only what changed', async () => {
    const first = workspace([task('a', 'Buy milk'), task('b', 'Call the dentist')]);
    stop = meaning.attach(first.ws);
    await indexed();
    stop();

    w.embedded = [];
    const again = workspace([task('a', 'Buy milk'), task('c', 'Renew passport')]);
    stop = meaning.attach(again.ws);
    await settle();
    // The stored index answers before anything is embedded again
    expect(meaning.indexed.done).toBe(2);
    await indexed();
    expect(w.embedded).toEqual(['Renew passport']);
    expect(meaning.indexed).toEqual({ done: 2, total: 2 });
  });

  it('ends the model after two idle minutes and loads it again for a search', async () => {
    stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
    await indexed();
    expect(w.alive.embed).toBe(1);
    await settle(2 * 60_000 - 2500);
    expect(w.alive.embed).toBe(1);
    await settle(3000);
    expect(w.alive.embed).toBe(0);
    expect(meaning.status).toBe('ready');

    w.asked = [];
    await meaning.search('milk');
    expect(w.asked.filter((a) => a.startsWith('embed:'))).toEqual(['embed:load', 'embed:embed']);
    expect(w.alive.embed).toBe(1);
  });

  it('stops: workers end, its state goes, and a stopped start changes nothing', async () => {
    const { ws, set } = workspace([task('a', 'Buy milk')]);
    stop = meaning.attach(ws);
    stop();
    await indexed();
    expect(meaning.status).toBe('off');
    expect(w.embedded).toEqual([]);
    expect(w.alive).toEqual({ embed: 0, index: 0 });

    stop = meaning.attach(ws);
    await indexed();
    stop();
    expect(w.alive).toEqual({ embed: 0, index: 0 });
    set([task('a', 'Buy oat milk')]);
    await indexed();
    expect(w.embedded).toEqual(['Buy milk']);
    expect(await meaning.search('milk')).toEqual([]);
  });

  it("starts anew for another account, without the first account's index", async () => {
    stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
    await indexed();
    stop();

    account();
    w.embedded = [];
    stop = meaning.attach(workspace([task('x', 'Steuererklärung abgeben')]).ws);
    await indexed();
    expect(w.embedded).toEqual(['Steuererklärung abgeben']);
    expect((await meaning.search('tax')).map((h) => h.id)).toEqual(['x']);
  });

  it('says so when this server offers no model, and downloads nothing', async () => {
    w.present = false;
    t.base = null;
    stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
    await indexed();
    expect(meaning.status).toBe('unavailable');
    expect(w.asked).not.toContain('embed:download');
  });

  it('local mode asks the server nothing by itself: the model comes with "Download now"', async () => {
    w.present = false;
    t.local = true;
    t.baseAsked = 0;
    try {
      stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
      await indexed();
      expect(meaning.status).toBe('absent');
      expect(t.baseAsked).toBe(0);
      expect(w.asked).not.toContain('embed:download');

      meaning.downloadNow();
      await indexed();
      expect(t.baseAsked).toBe(1);
      expect(w.asked).toContain('embed:download');
      expect(meaning.status).toBe('ready');
    } finally {
      t.local = false;
    }
  });

  describe('the Android app', () => {
    /** Wi-Fi or not, charging or not, with their change events */
    function device(type: string, charging: boolean) {
      const connection = Object.assign(new EventTarget(), { type });
      const battery = Object.assign(new EventTarget(), { charging });
      vi.stubGlobal('navigator', { connection, getBattery: async () => battery });
      return {
        connect(next: string) {
          connection.type = next;
          connection.dispatchEvent(new Event('change'));
        },
        plug(next: boolean) {
          battery.charging = next;
          battery.dispatchEvent(new Event('chargingchange'));
        },
      };
    }

    beforeEach(() => {
      t.native = true;
      w.present = false;
    });

    it('waits for Wi-Fi and power, then downloads and indexes', async () => {
      const d = device('cellular', false);
      stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
      await indexed();
      expect(meaning.status).toBe('absent');

      d.connect('wifi');
      await indexed();
      expect(meaning.status).toBe('absent');
      expect(w.asked).not.toContain('embed:download');

      d.plug(true);
      await indexed();
      expect(w.asked).toContain('embed:download');
      expect(meaning.status).toBe('ready');
      expect(w.embedded).toEqual(['Buy milk']);
    });

    it('"Download now" skips the wait and shows the progress', async () => {
      device('cellular', false);
      w.hold = true;
      stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
      await indexed();
      expect(meaning.status).toBe('absent');

      meaning.downloadNow();
      await settle();
      expect(meaning.status).toBe('downloading');
      expect(meaning.download).toEqual({ done: 10, total: 20 });
      w.finishDownload!();
      await indexed();
      expect(meaning.status).toBe('ready');
    });

    it('stopping while it waits for Wi-Fi ends the wait and downloads nothing', async () => {
      const d = device('cellular', false);
      stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
      await indexed();
      stop();
      stop = null;
      d.connect('wifi');
      d.plug(true);
      await indexed();
      expect(w.asked).not.toContain('embed:download');
      expect(meaning.status).toBe('off');
    });

    it('a failed download says why, and "Download now" tries again', async () => {
      device('wifi', true);
      w.failDownload = true;
      stop = meaning.attach(workspace([task('a', 'Buy milk')]).ws);
      await indexed();
      expect(meaning.status).toBe('failed');
      expect(meaning.error).toBe('The download failed');

      w.failDownload = false;
      meaning.downloadNow();
      await indexed();
      expect(meaning.status).toBe('ready');
      expect(meaning.error).toBeNull();
      expect(w.embedded).toEqual(['Buy milk']);
    });
  });
});
