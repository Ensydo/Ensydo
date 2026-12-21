import 'fake-indexeddb/auto';
import { localCrypto } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { UNDO_MS } from './changes';
import { AiDb, AiStore, KEEP_MS } from './store';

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

  it('keeps a provider’s key sealed, and forgets it', async () => {
    const { db, store } = fresh();
    expect(await store.key('openai')).toBeNull();
    await store.setKey('openai', 'sk-secret');
    expect(await store.key('openai')).toBe('sk-secret');
    expect(await store.key('anthropic')).toBeNull();
    const row = (await db.secrets.get('openai'))!;
    expect(new TextDecoder().decode(row.s)).not.toContain('sk-secret');
    // Sealed for its own row: moved to another provider's, it doesn't open
    await db.secrets.put({ id: 'anthropic', s: row.s });
    await expect(store.key('anthropic')).rejects.toThrow();
    await store.setKey('openai', null);
    expect(await store.key('openai')).toBeNull();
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
