import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { beforeEach, expect, test } from 'vitest';

// The native Android app's pages that read this app's storage at the update and delete an account's
// part of it once its person logs out there (apps/android/native, movein/OldPage.kt; s0w7UGSM). They
// run in the WebView on this app's own storage, so their scripts are checked here.

const assets = join(import.meta.dirname, '../../../android/native/app/src/main/assets/movein');
const script = (name: string) => readFileSync(join(assets, name), 'utf8');

const values = new Map<string, string>();
const storage = {
  get length() {
    return values.size;
  },
  key: (i: number) => [...values.keys()][i] ?? null,
  getItem: (k: string) => values.get(k) ?? null,
  removeItem: (k: string) => void values.delete(k),
};

/** A page with these scripts, as the app talks to it. */
function open(...names: string[]) {
  let first: ((e: unknown) => void) | undefined;
  const page = runInThisContext(
    `(function (localStorage, addEventListener, removeEventListener) {${names.map(script).join('\n')}\n})`,
  ) as (...a: unknown[]) => void;
  page(
    storage,
    (_: string, f: typeof first) => (first = f),
    () => (first = undefined),
  );
  const waiting = new Map<number, (a: { ok?: unknown; error?: string }) => void>();
  const port = {
    onmessage: undefined as ((e: { data: string }) => void) | undefined,
    postMessage(text: string) {
      const a = JSON.parse(text) as { id: number; ok?: unknown; error?: string };
      waiting.get(a.id)?.(a);
    },
  };
  first!({ source: null, ports: [port] });
  let id = 0;
  return (op: string, q: object = {}) =>
    new Promise<{ ok?: unknown; error?: string }>((answer) => {
      waiting.set(++id, answer);
      port.onmessage!({ data: JSON.stringify({ ...q, op, id }) });
    });
}

const database = (name: string) =>
  new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(name, 130);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('meta', { keyPath: 'key' });
      r.result.createObjectStore('records', { keyPath: 'id' });
      const t = r.transaction!;
      for (const key of ['localKey', 'sealedMasterKey', 'sessionKeyCopy'])
        t.objectStore('meta').put({ key, value: `v-${key}` });
      t.objectStore('records').put({ id: 'a', sealed: new Uint8Array([1, 2, 3]) });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error!);
  });

const names = async () => (await indexedDB.databases()).map((d) => d.name).sort();

test('only the page that deletes loads what deletes', () => {
  expect(script('index.html')).not.toContain('forget');
  expect(script('forget.html')).toContain('forget.js');
});

beforeEach(async () => {
  // A new one: a page keeps its connections open, and they would hold a deletion up.
  globalThis.indexedDB = new IDBFactory();
  values.clear();
  values.set('ensydo:me', '{"id":"u1"}').set('ensydo:theme', 'dark');
  (await database('ensydo-u1')).close();
  (await database('ensydo-p1')).close();
});

const keys = (page: ReturnType<typeof open>, db: string) => page('keys', { db, table: 'meta' });

test("the move's page only reads: it has no way to delete", async () => {
  const page = open('page.js');
  expect(
    await page('forget', { values: ['ensydo:me'], rows: [], dbs: ['ensydo-u1'] }),
  ).toMatchObject({
    error: 'missing',
  });
  expect(await page('about')).toMatchObject({
    ok: { local: { 'ensydo:me': '{"id":"u1"}', 'ensydo:theme': 'dark' } },
  });
  expect(
    await page('rows', { db: 'ensydo-u1', table: 'records', after: null, limit: 10 }),
  ).toMatchObject({ ok: { rows: '[{"id":"a","sealed":{"$b":"AQID"}}]', last: null } });
  // Asking for a database that isn't there doesn't make it.
  expect(await page('open', { db: 'ensydo-none' })).toMatchObject({ ok: null });
  expect(await names()).toEqual(['ensydo-p1', 'ensydo-u1']);
});

test('what is named goes, everything else stays', async () => {
  const page = open('page.js', 'forget.js');
  // Read before, so the page itself holds a connection to it.
  await keys(page, 'ensydo-u1');
  expect(
    await page('forget', { values: ['ensydo:me', 'ensydo:gone'], rows: [], dbs: ['ensydo-u1'] }),
  ).toMatchObject({ ok: null });
  expect([...values.keys()]).toEqual(['ensydo:theme']);
  expect(await names()).toEqual(['ensydo-p1']);
  expect((await keys(page, 'ensydo-p1')).ok).toEqual([
    'localKey',
    'sealedMasterKey',
    'sessionKeyCopy',
  ]);
});

test("a refused session's keys go without its tasks", async () => {
  const page = open('page.js', 'forget.js');
  const row = (db: string, key: string) => ({ db, table: 'meta', key });
  const rows = [
    row('ensydo-u1', 'sealedMasterKey'),
    row('ensydo-u1', 'sessionKeyCopy'),
    row('ensydo-u1', 'never-there'),
    row('ensydo-none', 'sealedMasterKey'),
  ];
  // Twice: a run that was cut short is done over.
  for (let i = 0; i < 2; i++)
    expect(await page('forget', { values: [], rows, dbs: [] })).toMatchObject({ ok: null });
  expect((await keys(page, 'ensydo-u1')).ok).toEqual(['localKey']);
  expect((await page('keys', { db: 'ensydo-u1', table: 'records' })).ok).toEqual(['a']);
  expect(await names()).toEqual(['ensydo-p1', 'ensydo-u1']);
});

/** Cache Storage as the old app left it: search by meaning's model and the app's own shell. */
function fakeCaches(files: Record<string, Record<string, Uint8Array>>) {
  const made: string[] = [];
  const caches = {
    has: async (name: string) => name in files,
    open: async (name: string) => {
      made.push(name);
      files[name] ??= {};
      return {};
    },
    match: async (key: string, o?: { cacheName?: string }) => {
      const bytes = o?.cacheName ? files[o.cacheName]?.[key] : undefined;
      return bytes ? new Response(new Blob([bytes as BlobPart])) : undefined;
    },
    delete: async (name: string) => delete files[name],
  };
  Object.assign(globalThis, { caches });
  return made;
}

const sha = 'a'.repeat(64);
const modelKey = `/ensydo-model/${sha}`;

// @feature:search.by-meaning
test("the move's page reads the old app's model, in parts, and only that cache", async () => {
  const file = new Uint8Array(3 * (1 << 18) + 5).map((_, i) => i % 251);
  const files = { 'ensydo-model': { [modelKey]: file }, 'shell-1': { '/x': new Uint8Array(1) } };
  const made = fakeCaches(files);
  const page = open('page.js');
  expect(await page('cached', { key: modelKey })).toEqual({ id: 1, ok: file.length });
  const a = (await page('cachedPart', { key: modelKey, from: 0 })).ok as string;
  const b = (await page('cachedPart', { key: modelKey, from: 3 << 18 })).ok as string;
  const back = Buffer.concat([Buffer.from(a, 'base64'), Buffer.from(b, 'base64')]);
  expect(new Uint8Array(back)).toEqual(file);
  // No other key, cache or file, and no way to delete.
  expect(await page('cached', { key: '/x' })).toMatchObject({ error: 'missing' });
  expect(await page('cached', { key: `/ensydo-model/${'b'.repeat(64)}` })).toMatchObject({
    ok: null,
  });
  expect(await page('dropCache', { cache: 'ensydo-model' })).toMatchObject({ error: 'missing' });
  expect(made).toEqual([]);
});

// @feature:search.by-meaning
test("no model in the old app: asking doesn't make its cache", async () => {
  const files: Record<string, Record<string, Uint8Array>> = {};
  const made = fakeCaches(files);
  const page = open('page.js');
  expect(await page('cached', { key: modelKey })).toMatchObject({ ok: null });
  expect(made).toEqual([]);
  expect(Object.keys(files)).toEqual([]);
});

// @feature:search.by-meaning
test("the page that deletes takes the old app's model and nothing else", async () => {
  const files = {
    'ensydo-model': { [modelKey]: new Uint8Array(4) },
    'shell-1': { '/x': new Uint8Array(1) },
  };
  fakeCaches(files);
  const page = open('page.js', 'forget.js');
  expect(await page('dropCache', { cache: 'shell-1' })).toMatchObject({ error: 'missing' });
  expect(await page('dropCache', { cache: 'ensydo-model' })).toMatchObject({ ok: null });
  expect(Object.keys(files)).toEqual(['shell-1']);
});
