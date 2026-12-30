import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { keptEdits } from './kept-edits';
import { sealed } from './sealed-store';
import { EnsydoDb } from './storage';

const app = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('./app.svelte', () => ({ app }));
const { hasContent, keptDrafts } = await import('./kept-draft.svelte');
type DraftContents = import('./kept-draft.svelte').DraftContents;

let n = 0;
const draft = (extra: Partial<DraftContents> = {}): DraftContents => ({
  title: '',
  body: '',
  listId: 'l1',
  start: null,
  reminders: [],
  repeat: null,
  deadline: null,
  deadlineReminders: [],
  someday: false,
  duration: null,
  evening: false,
  tags: [],
  assignee: null,
  checklistMode: false,
  completedAt: null,
  picked: false,
  pickedPriority: null,
  lines: {},
  ...extra,
});
/** Waits for the writes `keep` and `forget` don't wait for */
// The writes made so far, not a fixed time: sealing a draft takes longer on a busy runner under
// coverage (main went red waiting 20 ms).
const settled = () => keptDrafts.written();

describe('hasContent', () => {
  it('is text, a checklist line or a file', () => {
    expect(hasContent(draft(), [])).toBe(false);
    expect(hasContent(draft({ title: '  ' }), [])).toBe(false);
    expect(hasContent(draft({ title: 'Milk' }), [])).toBe(true);
    expect(hasContent(draft({ body: 'notes' }), [])).toBe(true);
    expect(hasContent(draft(), [new File(['x'], 'x.txt')])).toBe(true);
    const line = { text: 'eggs', done: null, order: 'a0', deletedAt: null };
    expect(hasContent(draft({ lines: { a: line } }), [])).toBe(true);
    expect(hasContent(draft({ lines: { a: { ...line, deletedAt: '2026-10-01' } } }), [])).toBe(
      false,
    );
    expect(hasContent(draft({ lines: { a: { ...line, text: ' ' } } }), [])).toBe(false);
  });
});

describe('keptDrafts', () => {
  it('keeps a new task given up, for the next one, in the local database', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    expect(keptDrafts.value).toBeNull();
    const kept = keptDrafts.keep(draft({ title: 'Call Ann', tags: ['phone'] }), []);
    expect(kept?.contents.title).toBe('Call Ann');
    expect(keptDrafts.value).toBe(kept);
    await settled();
    expect((await sealed(db).drafts.get('new'))?.draft).toMatchObject({ title: 'Call Ann' });

    // Read back on the next start.
    app.db = new EnsydoDb(db.name);
    await keptDrafts.load();
    expect(keptDrafts.value?.contents).toMatchObject({ title: 'Call Ann', tags: ['phone'] });
    expect(keptDrafts.value?.files).toEqual([]);
    await db.delete();
  });

  it('keeps nothing empty, and drops what was kept', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    keptDrafts.keep(draft({ title: 'Something' }), []);
    expect(keptDrafts.keep(draft({ title: ' ' }), [])).toBeNull();
    expect(keptDrafts.value).toBeNull();
    await settled();
    expect(await sealed(db).drafts.get('new')).toBeUndefined();
    keptDrafts.keep(draft({ title: 'Again' }), []);
    keptDrafts.forget();
    await settled();
    expect(await sealed(db).drafts.get('new')).toBeUndefined();
    await db.delete();
  });

  it('reads a draft kept before the start date was called that', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    const { start: _, ...old } = draft({ title: 'Old' });
    await db.drafts.put({
      key: 'new',
      draft: { ...old, due: { date: '2026-10-20', time: null } } as unknown as DraftContents,
      files: [],
      at: 1,
    });
    await keptDrafts.load();
    expect(keptDrafts.value?.contents.start).toEqual({ date: '2026-10-20', time: null });
    expect(keptDrafts.value?.contents).not.toHaveProperty('due');
    expect(keptDrafts.value?.at).toBe(1);
    // The same database: read once.
    keptDrafts.value = null;
    await keptDrafts.load();
    expect(keptDrafts.value).toBeNull();
    await db.delete();
  });

  it('saves a new task as it’s written without giving it up: the next start begins with it', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    await keptDrafts.save(draft({ title: 'Call the den' }), []);
    // Not offered to another new task meanwhile.
    expect(keptDrafts.value).toBeNull();
    expect((await sealed(db).drafts.get('new'))?.draft).toMatchObject({ title: 'Call the den' });

    // The app killed, started again: that one's the kept one.
    app.db = new EnsydoDb(db.name);
    await keptDrafts.load();
    expect(keptDrafts.value?.contents.title).toBe('Call the den');
    await db.delete();
  });

  it('holds what was kept again once the one written is added, thrown away or emptied', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const title = async () => ((await sealed(db).drafts.get('new'))?.draft as DraftContents)?.title;
    keptDrafts.keep(draft({ title: 'Given up' }), []);
    await keptDrafts.save(draft({ title: 'Written' }), []);
    expect(await title()).toBe('Written');
    await keptDrafts.release();
    expect(await title()).toBe('Given up');
    expect(keptDrafts.value?.contents.title).toBe('Given up');
    await keptDrafts.save(draft({ title: 'Again' }), []);
    await keptDrafts.save(draft({ title: ' ' }), []);
    expect(await title()).toBe('Given up');
    keptDrafts.forget();
    await keptDrafts.save(draft({ title: 'Last' }), []);
    await keptDrafts.release();
    expect(await sealed(db).drafts.get('new')).toBeUndefined();
    await db.delete();
  });

  it('is dropped only if it was saved between two times, and says if it has files', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const saved = keptDrafts.savedIn(db);
    const has = async () => !!(await sealed(db).drafts.get('new'));
    expect(await saved.hasFiles(0, Infinity)).toBe(false);
    const { at } = keptDrafts.keep(draft({ title: 'Call Ann' }), [new File(['x'], 'x.jpg')], 50)!;
    expect(at).toBe(50);
    await keptDrafts.written();
    expect(await saved.hasFiles(40, 60)).toBe(true);
    expect(await saved.hasFiles(51, 60)).toBe(false);
    await saved.drop(0, 49);
    expect(await has()).toBe(true);
    keptDrafts.keep(draft({ title: 'Call Ann' }), [], 50);
    await keptDrafts.written();
    expect(await saved.hasFiles(40, 60)).toBe(false);
    await saved.drop(50, 50);
    expect(await has()).toBe(false);
    await db.delete();
  });

  it('takes what was still being written as the page went, unless a newer one is saved', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const { put } = keptDrafts.savedIn(db);
    const get = () => sealed(db).drafts.get('new');
    keptDrafts.keep(draft({ title: 'Ca' }), [new File(['x'], 'x.jpg')], 50);
    await keptDrafts.written();
    await put({ key: 'new', draft: draft({ title: 'Call' }), at: 60, files: true });
    expect((await get())!.draft).toMatchObject({ title: 'Call' });
    await put({ key: 'new', draft: draft({ title: 'C' }), at: 55 });
    await put({ key: 'new', draft: null, at: 55 });
    expect((await get())!.draft).toMatchObject({ title: 'Call' });
    // Its file is still with it.
    expect(await sealed(db).drafts.get('new:files')).toBeDefined();
    // Another one, without files: it doesn't get them.
    await put({ key: 'new', draft: draft({ title: 'Other' }), at: 65, files: false });
    expect(await sealed(db).drafts.get('new:files')).toBeUndefined();
    await put({ key: 'new', draft: null, at: 70 });
    expect(await get()).toBeUndefined();
    await db.delete();
  });

  it('keeps a drawing still in the editor next to the files, which are not written again', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const photo = new File(['photo'], 'photo.jpg');
    const drawn = (json: string) => new File([json], 'Drawing.excalidraw');
    await keptDrafts.save(draft({}), [photo], drawn('one'));
    const files = await db.drafts.get('new:files');
    await keptDrafts.save(draft({}), [photo], drawn('one two'));
    expect(await db.drafts.get('new:files')).toEqual(files);
    // The page is gone, and opened again.
    app.db = new EnsydoDb(db.name);
    await keptDrafts.load();
    const kept = keptDrafts.value!.files;
    expect(await Promise.all(kept.map((f) => f.text()))).toEqual(['photo', 'one two']);
    // Closed: it's one of the files now, not there twice.
    await keptDrafts.save(draft({}), kept);
    app.db = new EnsydoDb(db.name);
    await keptDrafts.load();
    expect(keptDrafts.value!.files.map((f) => f.name)).toEqual(['photo.jpg', 'Drawing.excalidraw']);
    keptDrafts.forget();
    await keptDrafts.written();
    expect(await db.drafts.count()).toBe(0);
    await db.delete();
  });

  it('notes what it saves for a page going away, but nothing once logged out', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const note = vi.spyOn(keptEdits, 'noteDraft');
    const saved = keptDrafts.save(draft({ title: 'Call' }), []);
    expect(note).toHaveBeenCalledExactlyOnceWith(
      db.name,
      expect.objectContaining({ key: 'new', files: false }),
      expect.anything(),
    );
    await saved;
    db.close();
    keptDrafts.keep(draft({ title: 'Call Anna' }), []);
    expect(note).toHaveBeenCalledTimes(1);
    note.mockRestore();
    await db.delete();
  });

  it('writes files only when they change, in a row of their own', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    await keptDrafts.load();
    const puts = vi.spyOn(db.drafts, 'bulkPut');
    const written = () => puts.mock.calls.map(([rows]) => rows.map((r) => r.key).join('+'));
    const photo = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' });
    const pdf = new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' });
    await keptDrafts.save(draft({ title: 'P' }), [photo]);
    await keptDrafts.save(draft({ title: 'Ph' }), [photo]);
    await keptDrafts.save(draft({ title: 'Pho' }), [photo, pdf]);
    expect(written()).toEqual(['new+new:files', 'new', 'new+new:files']);
    expect((await sealed(db).drafts.get('new'))?.files).toEqual([]);

    const next = (app.db = new EnsydoDb(db.name));
    await keptDrafts.load();
    expect(keptDrafts.value?.files.map((f) => f.name)).toEqual(['photo.jpg', 'scan.pdf']);
    expect(await keptDrafts.value!.files[1]!.text()).toBe('%PDF');
    // The ones read back are the stored ones: not written again.
    const again = vi.spyOn(next.drafts, 'bulkPut');
    await keptDrafts.save(draft({ title: 'Photo' }), keptDrafts.value!.files);
    expect(again.mock.calls.map(([rows]) => rows.map((r) => r.key))).toEqual([['new']]);
    // None any more: the row goes.
    await keptDrafts.save(draft({ title: 'Photo' }), []);
    expect(await next.drafts.get('new:files')).toBeUndefined();
    await db.delete();
  });

  it('reads files kept with the text before they had a row of their own', async () => {
    const db = (app.db = new EnsydoDb(`drafts-${n++}`));
    const data = new Blob(['notes']);
    await db.drafts.put({
      key: 'new',
      draft: draft({ title: 'Old' }),
      files: [{ name: 'a.txt', type: 'text/plain', lastModified: 1, data }],
      at: 1,
    });
    await keptDrafts.load();
    expect(keptDrafts.value?.files.map((f) => f.name)).toEqual(['a.txt']);
    // Saved on: they move to their own row.
    await keptDrafts.save(draft({ title: 'Old one' }), keptDrafts.value!.files);
    app.db = new EnsydoDb(db.name);
    await keptDrafts.load();
    expect(keptDrafts.value?.contents.title).toBe('Old one');
    expect(keptDrafts.value?.files.map((f) => f.name)).toEqual(['a.txt']);
    await db.delete();
  });

  it('keeps nothing without a database (no user yet)', async () => {
    app.db = null;
    await keptDrafts.load();
    keptDrafts.forget();
    expect(keptDrafts.keep(draft({ title: 'x' }), [])?.contents.title).toBe('x');
  });
});
