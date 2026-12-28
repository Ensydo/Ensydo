import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { commentDraft, keepCommentDraft, putKeptDraft } from './comment-drafts';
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

  it('takes what was still being saved as the page went, unless a newer one is there', async () => {
    const db = new EnsydoDb(`comment-drafts-${Math.random()}`);
    const put = putKeptDraft(db);
    await put({ key: 'comment:a', draft: 'Half a line', at: 2 });
    await put({ key: 'comment:a', draft: 'Hal', at: 1 });
    await put({ key: 'comment:a', draft: null, at: 1 });
    expect(await commentDraft(db, 'a')).toBe('Half a line');
    await put({ key: 'comment:a', draft: null, at: 3 });
    expect(await commentDraft(db, 'a')).toBe('');
    db.close();
  });

  it('does nothing without a database', async () => {
    await keepCommentDraft(null, 'a', 'x');
    expect(await commentDraft(null, 'a')).toBe('');
  });
});
