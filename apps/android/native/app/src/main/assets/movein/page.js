'use strict';
// Reads what the Capacitor app kept in this WebView's storage (its origin was https://localhost),
// for the move into the native app (movein/OldPage.kt). It only reads: no write, no delete, no
// database it would create or upgrade. Values go out as stored, sealed ones sealed: there's no key
// here. It answers the app's questions over the one port it's given, one at a time.
//
//   about                                 -> { dbs: [name], local: { key: value } }
//   open  { db }                          -> { version, tables: { name: count } }, null: not there
//   rows  { db, table, after, limit }     -> { rows: JSON text, last }; last null: that was all
//   keys  { db, table }                   -> [key]
//   row   { db, table, key }              -> its JSON text, null: gone; bytes over BIG as { $big, $at }
//   part  { db, table, key, at, from }    -> base64 of up to PART bytes of a $big value
//   cached     { key }                    -> the size of a file of search by meaning's model in the
//                                            cache `ensydo-model`, null: not there
//   cachedPart { key, from }              -> base64 of up to PART bytes of it
//
// Bytes in a row are { $b: base64 }, a Blob's with its type too ({ $b, $blob }). Text cut inside an
// emoji is made whole (U+FFFD): half of one is no JSON the core reads.

/** A page of rows ends once it has this many characters. */
const PAGE = 1 << 20;
/** Bytes over this go in parts. */
const BIG = 1 << 18;
/** A multiple of 3, so the parts' base64 has no padding inside. */
const PART = 3 << 18;

const dbs = new Map();
/** The row its parts are being read of: read once, not once per part. */
let held = null;

const done = (r) =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

function base64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000)
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

const asBytes = (v) =>
  v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;

/** `v` as JSON can hold it. `big`: how many bytes stay inside. */
async function plain(v, big, at = []) {
  const blob = v instanceof Blob;
  const bytes = blob ? null : asBytes(v);
  if (blob || bytes) {
    const size = blob ? v.size : bytes.length;
    const type = blob ? { $blob: v.type } : {};
    if (size > big) return { $big: size, $at: at, ...type };
    return { $b: base64(bytes ?? new Uint8Array(await v.arrayBuffer())), ...type };
  }
  if (typeof v === 'string') return v.replace(/\p{Surrogate}/gu, '\uFFFD');
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return Promise.all(v.map((x, i) => plain(x, big, [...at, i])));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = await plain(x, big, [...at, k]);
  return out;
}

async function database(name) {
  if (dbs.has(name)) return dbs.get(name);
  // Opening one that isn't there would make it.
  if (!(await indexedDB.databases()).some((d) => d.name === name)) return null;
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open(name);
    // No version is asked for, so this comes only when it's gone since: nothing is made.
    r.onupgradeneeded = () => r.transaction.abort();
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  dbs.set(name, db);
  return db;
}

async function table(q) {
  const db = await database(q.db);
  if (!db || !db.objectStoreNames.contains(q.table)) throw new Error('missing');
  return db.transaction(q.table, 'readonly').objectStore(q.table);
}

/** Search by meaning's model as the old app kept it (apps/web lib/meaning/model.ts): only this cache. */
const MODEL_CACHE = 'ensydo-model';
/** The file of it being read: looked up once, not once per part. */
let model = null;

/** A file of the model, by its key (`/ensydo-model/<sha256>`, nothing else); null: not there. */
async function cached(key) {
  if (typeof key !== 'string' || !/^\/ensydo-model\/[0-9a-f]{64}$/.test(key))
    throw new Error('missing');
  if (model?.key === key) return model.blob;
  // Opening a cache that isn't there would make it.
  if (!(await caches.has(MODEL_CACHE))) return null;
  const r = await caches.match(key, { cacheName: MODEL_CACHE });
  model = { key, blob: r ? await r.blob() : null };
  return model.blob;
}

const ops = {
  async about() {
    const local = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      local[key] = localStorage.getItem(key);
    }
    return { dbs: (await indexedDB.databases()).map((d) => d.name), local };
  },
  async open(q) {
    const db = await database(q.db);
    if (!db) return null;
    const tables = {};
    for (const t of db.objectStoreNames)
      tables[t] = await done(db.transaction(t, 'readonly').objectStore(t).count());
    return { version: db.version, tables };
  },
  async rows(q) {
    const store = await table(q);
    const range = q.after == null ? null : IDBKeyRange.lowerBound(q.after, true);
    const found = await done(store.getAll(range, q.limit));
    const rows = [];
    let size = 0;
    for (const row of found) {
      rows.push(JSON.stringify(await plain(row, Infinity)));
      size += rows.at(-1).length;
      if (size > PAGE) break;
    }
    const all = rows.length === found.length && found.length < q.limit;
    return {
      rows: `[${rows.join(',')}]`,
      last: all ? null : found[rows.length - 1][store.keyPath],
    };
  },
  async keys(q) {
    return done((await table(q)).getAllKeys());
  },
  async row(q) {
    const row = await done((await table(q)).get(q.key));
    return row === undefined ? null : JSON.stringify(await plain(row, BIG));
  },
  async part(q) {
    const id = JSON.stringify([q.db, q.table, q.key]);
    if (held?.id !== id) held = { id, row: await done((await table(q)).get(q.key)) };
    let v = held.row;
    for (const k of q.at) v = v?.[k];
    const to = q.from + PART;
    if (v instanceof Blob) return base64(new Uint8Array(await v.slice(q.from, to).arrayBuffer()));
    const bytes = asBytes(v);
    if (!bytes) throw new Error('missing');
    return base64(bytes.subarray(q.from, to));
  },
  async cached(q) {
    return (await cached(q.key))?.size ?? null;
  },
  async cachedPart(q) {
    const blob = await cached(q.key);
    if (!blob || !Number.isSafeInteger(q.from) || q.from < 0) throw new Error('missing');
    return base64(new Uint8Array(await blob.slice(q.from, q.from + PART).arrayBuffer()));
  },
};

addEventListener('message', function first(e) {
  const port = e.ports[0];
  // The app's own message has no window behind it.
  if (e.source !== null || !port) return;
  removeEventListener('message', first);
  port.onmessage = async ({ data }) => {
    const q = JSON.parse(data);
    let answer;
    try {
      if (!Object.hasOwn(ops, q.op)) throw new Error('missing');
      answer = { id: q.id, ok: (await ops[q.op](q)) ?? null };
    } catch (err) {
      // The kind of error only: a message may quote a value.
      answer = { id: q.id, error: err?.message === 'missing' ? 'missing' : (err?.name ?? 'Error') };
    }
    port.postMessage(JSON.stringify(answer));
  };
  port.postMessage(JSON.stringify({ id: 0, ok: null }));
});
