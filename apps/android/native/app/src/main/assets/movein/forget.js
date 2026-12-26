'use strict';
// The one page that changes what the Capacitor app kept (movein/OldCopy.kt): what an account left
// there goes once its person logged out or deleted it here. The move's page (index.html) doesn't
// load this file, so it can only read. It removes exactly what's named, never by a pattern.
//
//   forget { values: [key], rows: [{ db, table, key }], dbs: [name] } -> null, once all of it is gone
//   dropCache { cache: 'ensydo-model' } -> null, once search by meaning's model (that cache, no
//                                          other) is gone: the native app's model is other files
//                                          (meaning/OldModel.kt)

ops.forget = async (q) => {
  for (const key of q.values) localStorage.removeItem(key);
  for (const r of q.rows) {
    const db = await database(r.db);
    // Gone already, or never there: that's what was asked for.
    if (!db || !db.objectStoreNames.contains(r.table)) continue;
    const t = db.transaction(r.table, 'readwrite', { durability: 'strict' });
    t.objectStore(r.table).delete(r.key);
    await new Promise((ok, no) => {
      t.oncomplete = ok;
      t.onabort = () => no(t.error);
    });
  }
  for (const name of q.dbs) {
    // This page's own connection would hold the deletion up.
    dbs.get(name)?.close();
    dbs.delete(name);
    await done(indexedDB.deleteDatabase(name));
  }
  return null;
};

/** Search by meaning's model as the old app kept it (apps/web lib/meaning/model.ts): only this cache. */
const MODEL_CACHE = 'ensydo-model';

ops.dropCache = async (q) => {
  if (q.cache !== MODEL_CACHE) throw new Error('missing');
  await caches.delete(MODEL_CACHE);
  return null;
};
