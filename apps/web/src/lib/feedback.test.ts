import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { feedback, isProblem, NOTE_MS, UNDO_MS } from './feedback.svelte';

describe('feedback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    feedback.entries = [];
    feedback.holds.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('shows the newest Undo; ⌘Z still reaches the older one until it runs out', () => {
    const first = vi.fn();
    const second = vi.fn();
    feedback.undoable('First', first);
    feedback.undoable('Second', second);
    expect(feedback.shown?.message).toBe('Second');
    expect(feedback.undoLatest()).toBe(true);
    expect(second).toHaveBeenCalled();
    expect(feedback.shown?.message).toBe('First');
    vi.advanceTimersByTime(UNDO_MS);
    expect(feedback.shown).toBeNull();
    expect(feedback.undoLatest()).toBe(false);
    expect(first).not.toHaveBeenCalled();
  });

  it("keeps the phone's word and the line under it; the line doesn't stretch an Undo's time", () => {
    feedback.undoable('Done. Next: Tomorrow', () => {}, { short: 'Done', line: 'Next: Tomorrow' });
    expect(feedback.shown).toMatchObject({
      message: 'Done. Next: Tomorrow',
      short: 'Done',
      line: 'Next: Tomorrow',
      detail: null,
      duration: UNDO_MS,
    });
    feedback.undoable('Comment deleted', () => {});
    expect(feedback.shown).toMatchObject({ short: null, line: null });
  });

  it('offers one thing to do about a note: it runs once, and the note goes', () => {
    const run = vi.fn();
    feedback.offer('Picture attached', { label: 'Edit', run });
    expect(feedback.shown?.action?.label).toBe('Edit');
    expect(feedback.shown?.undo).toBeNull();
    // A note with a button stays as long as an Undo, not a plain note's moment.
    vi.advanceTimersByTime(NOTE_MS);
    expect(feedback.shown?.message).toBe('Picture attached');
    expect(feedback.act()).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(feedback.shown).toBeNull();
    expect(feedback.act()).toBe(false);
    // Unused, it runs out.
    feedback.offer('Picture attached', { label: 'Edit', run });
    vi.advanceTimersByTime(UNDO_MS);
    expect(feedback.shown).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('deletes for good only when it goes without Undo', () => {
    const commit = vi.fn();
    const cancel = vi.fn();
    feedback.undoable('Deleted for good', cancel, { commit });
    feedback.undo();
    expect(cancel).toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();

    feedback.undoable('Deleted for good', cancel, { commit });
    feedback.dismiss();
    expect(commit).toHaveBeenCalledTimes(1);

    feedback.undoable('Deleted for good', cancel, { commit });
    vi.advanceTimersByTime(UNDO_MS);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("holds the shown one's time while something holds it", () => {
    feedback.undoable('Trashed', () => {});
    vi.advanceTimersByTime(UNDO_MS - 1000);
    feedback.hold('pointer', true);
    vi.advanceTimersByTime(UNDO_MS * 2);
    expect(feedback.shown).not.toBeNull();
    feedback.hold('pointer', false);
    vi.advanceTimersByTime(999);
    expect(feedback.shown).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(feedback.shown).toBeNull();
  });

  it('a note never stacks, and has no Undo', () => {
    feedback.note('Link copied');
    feedback.note('Link copied');
    expect(feedback.entries).toHaveLength(1);
    expect(feedback.undoLatest()).toBe(false);
    vi.advanceTimersByTime(NOTE_MS);
    expect(feedback.shown).toBeNull();
  });

  it('one banner per key', () => {
    feedback.warn({ key: 'save', message: 'Not saved' });
    feedback.warn({ key: 'save', message: 'Not saved again' });
    expect(feedback.notices.map((n) => n.message)).toEqual(['Not saved again']);
    feedback.clear('save');
    expect(feedback.notices).toEqual([]);
  });
});

describe('the banners on the screen (TtOIKumj)', () => {
  beforeEach(() => {
    for (const n of feedback.notices) feedback.clear(n.key);
  });

  it('show one offer at a time, the next once that one is gone, problems beside it', () => {
    feedback.warn({ key: 'recovery-check', tone: 'offer', message: 'Still have your key?' });
    feedback.warn({ key: 'support', tone: 'offer', message: 'Enjoying Ensydo?' });
    feedback.warn({ key: 'sync-failed', message: "Couldn't sync" });
    expect(feedback.banners.map((n) => n.key)).toEqual(['recovery-check', 'sync-failed']);
    feedback.clear('recovery-check');
    expect(feedback.banners.map((n) => n.key)).toEqual(['support', 'sync-failed']);
  });

  it('show where the account stands before a suggestion', () => {
    feedback.warn({ key: 'recovery-check', tone: 'offer', message: 'Still have your key?' });
    feedback.warn({ key: 'plan-free-ends', tone: 'offer', account: true, message: 'Sync ends' });
    expect(feedback.banners.map((n) => n.key)).toEqual(['plan-free-ends']);
    feedback.clear('plan-free-ends');
    expect(feedback.banners.map((n) => n.key)).toEqual(['recovery-check']);
  });
});

it('offers Tell us only for a problem: not an offer, where the account stands or an update (BEDaDKMt)', () => {
  expect(isProblem({ key: 'sync-failed', message: "Couldn't sync" })).toBe(true);
  expect(isProblem({ key: 'support', tone: 'offer', message: 'Enjoying Ensydo?' })).toBe(false);
  expect(isProblem({ key: 'plan', account: true, message: 'Sync ends' })).toBe(false);
  expect(isProblem({ key: 'sync-limit', update: true, message: 'Update the app' })).toBe(false);
});
