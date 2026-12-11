import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { sealed } from './sealed-store';
import { DexieStorage, EnsydoDb, type StoredDraft } from './storage';

const SECRET = 'Persimmon';

/** Everything the database holds, raw, as text (Blobs and bytes as their text) */
async function rawText(name: string) {
  const db = new Dexie(name);
  await db.open();
  const rows = await Promise.all(db.tables.map((t) => t.toArray()));
  db.close();
  const blobs: Promise<string>[] = [];
  const text = JSON.stringify(rows, (_k, v: unknown) => {
    if (v instanceof Uint8Array) return new TextDecoder().decode(v);
    if (v instanceof Blob) {
      blobs.push(v.text());
      return `blob#${blobs.length - 1}`;
    }
    return v;
  });
  return text + (await Promise.all(blobs)).join('\n');
}

const draft = (): StoredDraft => ({
  key: 'kept',
  draft: { title: `${SECRET} pie`, start: null },
  files: [
    {
      name: `${SECRET}.txt`,
      type: 'text/plain',
      lastModified: 1,
      data: new Blob([`${SECRET} recipe`], { type: 'text/plain' }),
    },
  ],
  at: 5,
});

describe('sealed tables (previews, drafts, calendars)', () => {
  it('keep values sealed, Blobs included, and give them back as written', async () => {
    const name = `stores-${Math.random()}`;
    const db = new EnsydoDb(name);
    const s = sealed(db);
    await s.drafts.put(draft());
    await s.previews.put({ id: 'a1', lines: [`${SECRET} first line`], width: 3 });
    await s.calendars.put({
      id: 'c1',
      url: `https://example.com/${SECRET}.ics`,
      body: `BEGIN:VCALENDAR\nSUMMARY:${SECRET}`,
      fetchedAt: 9,
      error: null,
    });
    const got = (await s.drafts.get('kept'))!;
    expect(got.draft).toEqual(draft().draft);
    expect(got.files[0]!.data).toBeInstanceOf(Blob);
    expect(await got.files[0]!.data.text()).toBe(`${SECRET} recipe`);
    expect(got.files[0]!.data.type).toBe('text/plain');
    expect(await s.previews.get('a1')).toEqual({
      id: 'a1',
      lines: [`${SECRET} first line`],
      width: 3,
    });
    expect((await s.calendars.toArray()).map((c) => c.body)).toEqual([
      `BEGIN:VCALENDAR\nSUMMARY:${SECRET}`,
    ]);
    expect(await s.drafts.primaryKeys()).toEqual(['kept']);
    expect(await rawText(name)).not.toContain(SECRET);
    // A sealed row moved to another key doesn't open
    const row = await db.previews.get('a1');
    await db.previews.put({ ...row!, id: 'a2' });
    await expect(s.previews.get('a2')).rejects.toThrow();
    await s.drafts.delete('kept');
    expect(await s.drafts.get('kept')).toBeUndefined();
    db.close();
  });

  it('read rows from before as they are; sealing them keeps everything', async () => {
    const name = `stores-old-${Math.random()}`;
    const db = new EnsydoDb(name);
    await db.drafts.put(draft());
    await db.previews.put({
      id: 'a1',
      lines: [SECRET],
      thumb: new Blob(['jpg'], { type: 'image/jpeg' }),
    });
    await db.calendars.put({ id: 'c1', url: 'u', body: SECRET, fetchedAt: 1, error: null });
    const s = sealed(db);
    expect((await s.drafts.get('kept'))!.draft).toEqual(draft().draft);
    await new DexieStorage(db).sealAll();
    expect(await rawText(name)).not.toContain(SECRET);
    const d = (await s.drafts.get('kept'))!;
    expect(d.draft).toEqual(draft().draft);
    expect(await d.files[0]!.data.text()).toBe(`${SECRET} recipe`);
    const p = (await s.previews.get('a1'))!;
    expect(await p.thumb!.text()).toBe('jpg');
    expect(p.thumb!.type).toBe('image/jpeg');
    expect((await s.calendars.get('c1'))!.body).toBe(SECRET);
    db.close();
  });

  it("doesn't overwrite a row written while it was sealing", async () => {
    const name = `stores-race-${Math.random()}`;
    const db = new EnsydoDb(name);
    await db.drafts.put(draft());
    const s = sealed(db);
    // Written between sealAll's read and its write: a new draft (sealed, as the app writes)
    const original = db.drafts.toArray.bind(db.drafts);
    db.drafts.toArray = (async () => {
      const rows = await original();
      await s.drafts.put({ ...draft(), at: 6, draft: { title: 'newer' } });
      return rows;
    }) as typeof db.drafts.toArray;
    expect(await s.drafts.sealAll()).toBe(0);
    db.drafts.toArray = original;
    expect((await s.drafts.get('kept'))!.draft).toEqual({ title: 'newer' });
    db.close();
  });
});
