import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  commentDraft,
  commentEdits,
  dropCommentEdit,
  dropSavedEdit,
  dropSentDraft,
  editedComment,
  keepCommentDraft,
  keepCommentEdit,
  onCommentSent,
} from './comment-drafts';
import { keptEdits } from './kept-edits';
import { sealed } from './sealed-store';
import { EnsydoDb } from './storage';

describe('comment drafts', () => {
  it('keeps one per task until it is emptied', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    expect(await commentDraft(db, 'a')).toBe('');
    void keepCommentDraft(db, 'a', 'Hal');
    await keepCommentDraft(db, 'a', 'Half a **thought**');
    await keepCommentDraft(db, 'b', 'Other');
    expect(await commentDraft(db, 'a')).toBe('Half a **thought**');
    expect(await commentDraft(db, 'b')).toBe('Other');
    await keepCommentDraft(db, 'a', '  \n');
    expect(await commentDraft(db, 'a')).toBe('');
    expect(await db.drafts.get('comment:a')).toBeUndefined();
    // The given-up new task's draft isn't touched.
    expect(await db.drafts.count()).toBe(1);
    db.close();
  });

  it('emptied right after the last letter stays empty', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    void keepCommentDraft(db, 'a', 'Sent at once');
    await keepCommentDraft(db, 'a', '');
    await new Promise((r) => setTimeout(r, 20));
    expect(await commentDraft(db, 'a')).toBe('');
    db.close();
  });

  it('once sent it goes, and every field is told after that (wfgdxuBA)', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    const told: unknown[] = [];
    const stop = onCommentSent((ids, body) => told.push([ids, body]));
    await keepCommentDraft(db, 'a', 'With a file');
    const sent = dropSentDraft(db, 'a', 'With a file', ['b']);
    expect(told).toEqual([]);
    await sent;
    expect(await commentDraft(db, 'a')).toBe('');
    expect(told).toEqual([[['a', 'b'], 'With a file']]);
    // What was written since stays.
    await keepCommentDraft(db, 'a', 'And another thing');
    await dropSentDraft(db, 'a', 'With a file');
    expect(await commentDraft(db, 'a')).toBe('And another thing');
    stop();
    db.close();
  });

  it('emptied while it is read, it is read as empty (wfgdxuBA)', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    await keepCommentDraft(db, 'a', 'With a file');
    const { drafts } = sealed(db);
    const get = drafts.get.bind(drafts);
    let emptied: Promise<void> | undefined;
    vi.spyOn(db.drafts, 'get').mockImplementationOnce(((k: string) =>
      get(k).then((row) => {
        emptied = keepCommentDraft(db, 'a', '');
        return emptied.then(() => row);
      })) as unknown as typeof db.drafts.get);
    expect(await commentDraft(db, 'a')).toBe('');
    expect(emptied).toBeDefined();
    db.close();
  });

  it('is found under the IDs its task had before it moved, the last written one (wfgdxuBA)', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    const put = (id: string, draft: string, at: number) =>
      sealed(db).drafts.put({ key: `comment:${id}`, draft, files: [], at });
    await put('a', 'Half a thought', 1);
    expect(await commentDraft(db, 'b')).toBe('');
    expect(await commentDraft(db, 'b', ['a'])).toBe('Half a thought');
    await put('b', 'Half a thought more', 2);
    // Moved back: a third ID.
    expect(await commentDraft(db, 'c', ['a', 'b'])).toBe('Half a thought more');
    // Sent or emptied, it doesn't come back from under the old ones.
    await keepCommentDraft(db, 'c', '', ['a', 'b']);
    expect(await commentDraft(db, 'c', ['a', 'b'])).toBe('');
    expect(await db.drafts.count()).toBe(0);
    db.close();
  });

  it('is read with the last letters, still being written', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    void keepCommentDraft(db, 'a', 'typed');
    expect(await commentDraft(db, 'b', ['a'])).toBe('typed');
    db.close();
  });

  it('does nothing without a database', async () => {
    await keepCommentDraft(null, 'a', 'x');
    expect(await commentDraft(null, 'a')).toBe('');
  });
});

describe('comments being edited', () => {
  const edit = (id: string, text: string) => ({ taskId: 'a', id, was: 'before', text });

  it('are kept until saved, cancelled or as they were', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    void keepCommentEdit(db, edit('c1', 'aft'));
    await keepCommentEdit(db, edit('c1', 'after'));
    await keepCommentEdit(db, edit('c2', 'other'));
    await keepCommentDraft(db, 'a', 'a new one');
    // The task moved since: `a` is what it was.
    expect((await commentEdits(db, ['b', 'a'])).map((e) => e.text)).toEqual(['after', 'other']);
    expect(await commentEdits(db, ['b'])).toEqual([]);
    await keepCommentEdit(db, edit('c1', 'before'));
    await dropCommentEdit(db, edit('c2', ''));
    expect(await commentEdits(db, ['a'])).toEqual([]);
    expect(await commentDraft(db, 'a')).toBe('a new one');
    db.close();
  });

  it('are of the same comment, or of its copy in the list its task moved to', () => {
    const here = { id: 'c1', body: 'before' };
    const copy = { id: 'x', body: 'before' };
    expect(editedComment(edit('c1', 'after'), 'moved', [copy, here])).toBe(here);
    expect(editedComment(edit('c1', 'after'), 'moved', [{ id: 'y', body: 'z' }, copy])).toBe(copy);
    expect(editedComment(edit('c1', 'after'), 'moved', [])).toBeUndefined();
    // Its task didn't move: the comment was deleted elsewhere, and this one only says the same.
    expect(editedComment(edit('c1', 'after'), 'a', [copy])).toBeUndefined();
  });

  it('once saved, go only if not edited again since, here or in another tab', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    const texts = async () => (await commentEdits(db, ['a'])).map((e) => e.text);
    await keepCommentEdit(db, edit('c1', 'saved'));
    const savedAt = Date.now();
    await dropSavedEdit(db, edit('c1', 'saved'), savedAt - 1000);
    expect(await texts()).toEqual(['saved']);
    await dropSavedEdit(db, edit('c1', 'saved'), savedAt);
    expect(await texts()).toEqual([]);
    // (Another tab's: only its row says when.)
    const key = 'comment-edit:a:c1';
    await sealed(db).drafts.put({ key, draft: edit('c1', 'x'), files: [], at: savedAt + 1000 });
    await dropSavedEdit(db, edit('c1', 'saved'), savedAt);
    expect(await texts()).toEqual(['x']);
    db.close();
  });

  it('leave nothing after logging out with a field open', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    await db.open();
    const note = vi.spyOn(keptEdits, 'noteDraft');
    db.close();
    await keepCommentDraft(db, 'a', 'Half a thought');
    await keepCommentEdit(db, edit('c1', 'Half an edit'));
    expect(note).not.toHaveBeenCalled();
    note.mockRestore();
  });

  it('are nothing without a database', async () => {
    await keepCommentEdit(null, edit('c1', 'after'));
    expect(await commentEdits(null, ['a'])).toEqual([]);
  });
});
