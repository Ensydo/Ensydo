import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { localCrypto } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { UNDO_MS } from './changes';
import { AiDb, AiStore, KEEP_MS, aiDbName } from './store';

/** The question: long enough that sealed bytes never spell it by chance ('Q?' did, 1 in ~300) */
const QUESTION = 'What is due before the trip to Lisbon next week?';
const request = {
  system: 's',
  messages: [{ role: 'user' as const, content: QUESTION }],
  schema: {},
};

describe('what Ask keeps on this device, sealed (cNWkU9Bm)', async () => {
  const c = await localCrypto();
  const k = c.key(c.newKey());
  let n = 0;
  const fresh = () => {
    const db = new AiDb(`acct-${++n}`);
    return { db, store: new AiStore(db, { c, k }) };
  };

  it('keeps a key sealed, for the provider at its address only, and forgets it', async () => {
    const { db, store } = fresh();
    const home = 'http://10.0.0.5:11434/v1';
    expect(await store.key('ollama', home)).toBeNull();
    await store.setKey('ollama', home, 'sk-secret');
    expect(await store.key('ollama', home)).toBe('sk-secret');
    // The same server, whatever its path; never another host, port, scheme or provider
    expect(await store.key('ollama', 'http://10.0.0.5:11434')).toBe('sk-secret');
    for (const other of [
      'http://10.0.0.6:11434/v1',
      'http://10.0.0.5:1234/v1',
      'https://10.0.0.5:11434/v1',
    ])
      expect(await store.key('ollama', other), other).toBeNull();
    expect(await store.key('other', home)).toBeNull();
    const row = (await db.secrets.toArray())[0]!;
    expect(new TextDecoder().decode(row.s)).not.toContain('sk-secret');
    // Sealed for its own row: moved to another provider's, it doesn't open
    await db.secrets.put({ id: 'other http://10.0.0.5:11434', s: row.s });
    await expect(store.key('other', home)).rejects.toThrow();
    await store.setKey('ollama', home, null);
    expect(await store.key('ollama', home)).toBeNull();
  });

  it('forgets the key of every place at once, and nothing else', async () => {
    const { db, store } = fresh();
    await store.setKey('ollama', 'http://localhost:11434/v1', 'one');
    await store.setKey('openai', 'https://api.openai.com/v1', 'two');
    await db.sent.put({ id: 'x', at: 1, s: new Uint8Array([1]) });
    await store.forgetKeys();
    expect(await db.secrets.count()).toBe(0);
    expect(await db.sent.count()).toBe(1);
  });

  it('drops a key kept before keys had an address, and keeps the rest', async () => {
    const name = `acct-old-${++n}`;
    const old = new Dexie(aiDbName(name));
    old.version(2).stores({ secrets: 'id', sent: 'id, at', undo: 'id' });
    await old.table('secrets').put({ id: 'ollama', s: new Uint8Array([1]) });
    await old.table('sent').put({ id: 'x', at: 1, s: new Uint8Array([1]) });
    old.close();
    const db = new AiDb(name);
    expect(await db.secrets.count()).toBe(0);
    expect(await db.sent.count()).toBe(1);
  });

  it('lists what was sent newest first, for 30 days, and clears it', async () => {
    const { db, store } = fresh();
    const now = Date.now();
    const entry = (at: number) => ({
      at,
      provider: 'ollama' as const,
      base: 'b',
      model: 'm',
      request,
    });
    await store.logSent(entry(now - KEEP_MS - 1000));
    await store.logSent(entry(now - 1000));
    await store.logSent(entry(now));
    const sent = await store.sent(now);
    expect(sent.map((e) => e.at)).toEqual([now, now - 1000]);
    expect(sent[0]!.request).toEqual(request);
    expect(await db.sent.count()).toBe(2);
    const raw = (await db.sent.toArray())[0]!;
    expect(new TextDecoder().decode(raw.s)).not.toContain(QUESTION);
    await store.clearSent();
    expect(await store.sent()).toEqual([]);
  });

  it('keeps the last Ask change sealed for 24 h, one at a time (a9p7Ewvq)', async () => {
    const { db, store } = fresh();
    const now = Date.now();
    const applied = (at: number, title: string) => ({
      at,
      tasks: [{ id: 't', title, fields: [{ field: 'title' as const, before: 'a', after: title }] }],
    });
    expect(await store.lastChange(now)).toBeNull();
    await store.setLastChange(applied(now - 1000, 'Old'));
    await store.setLastChange(applied(now, 'Secret plan'));
    expect((await store.lastChange(now))!.tasks[0]!.title).toBe('Secret plan');
    expect(await db.undo.count()).toBe(1);
    expect(new TextDecoder().decode((await db.undo.toArray())[0]!.s)).not.toContain('Secret');
    // A day later it's gone
    expect(await store.lastChange(now + UNDO_MS)).toBeNull();
    expect(await db.undo.count()).toBe(0);
    await store.setLastChange(applied(now, 'Again'));
    await store.setLastChange(null);
    expect(await store.lastChange(now)).toBeNull();
  });
});
