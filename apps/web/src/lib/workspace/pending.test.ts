import { describe, expect, it } from 'vitest';
import { newRecord, ViewBuilder, type LocalRecord, type ShownChange } from '@ensydo/kernel';
import { PendingChanges, type PendingEdit } from './pending.js';

const t = '00000000100aa';
const ME = 'me-space';
const LIST = 'list-1';
const OTHER = 'list-2';
const rec = (id: string, spaceId: string, payload: unknown, seq = 1): LocalRecord => ({
  id,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: payload as LocalRecord['payload'],
  seq,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const list = (id: string, name: string, order: string) =>
  rec(id, id, {
    type: 'list',
    schema: 4,
    t,
    fields: { name, inbox: false, order, deletedAt: null },
  });
const task = (id: string, fields: Record<string, unknown> = {}, spaceId = LIST) =>
  rec(id, spaceId, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: 'task',
      title: id,
      body: '',
      completedAt: null,
      deletedAt: null,
      order: 'a0',
      ...fields,
    },
  });
/** `r` with these fields, as a write stores it (a newer time) */
const stored = (r: LocalRecord, fields: Record<string, unknown>, spaceId = r.spaceId) => {
  const p = r.payload as { fields: Record<string, unknown> };
  return rec(r.id, spaceId, { ...p, t: '00000000200aa', fields: { ...p.fields, ...fields } }, 2);
};

/**
 * workspace/data's part, in small: what's stored (`byId`), the view builder, and the pending
 * changes on top; `builds` counts the views made after the first.
 */
function setUp(records: LocalRecord[]) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const builder = new ViewBuilder({ inboxName: () => 'Inbox', me: () => ME });
  const pending = new PendingChanges(() => ME);
  const s = {
    byId,
    pending,
    view: builder.reset(records),
    builds: 0,
    /** An edit asked for: shown at once */
    ask(changes: ShownChange[]) {
      const { edit, show } = pending.add(changes, byId);
      if (show.changed.length || show.removed.length) {
        s.view = builder.update(show.changed, show.removed);
        s.builds++;
      }
      return edit;
    },
    /** Its write: stored (or not: failed), settled */
    write(edit: PendingEdit, put: LocalRecord[] = [], purge: string[] = []) {
      for (const r of put) byId.set(r.id, r);
      for (const id of purge) byId.delete(id);
      return pending.settle(edit);
    },
    /** A read of these records, begun at `mark` (now, unless given) */
    read(ids: string[], mark = pending.mark) {
      const changed = ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
      const removed = ids.filter((id) => !byId.has(id));
      const got = pending.read({ changed, removed }, byId, mark);
      if (got.changed.length || got.removed.length) {
        s.view = builder.update(got.changed, got.removed);
        s.builds++;
      }
    },
    /** A whole read */
    readAll() {
      s.view = builder.reset(pending.all(byId, pending.mark));
      s.builds++;
    },
    task: (id: string) => s.view.tasks.get(id),
  };
  return s;
}

describe('PendingChanges', () => {
  it('shows a change at once, and its read-back, the same, builds nothing again', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ id: 'a', fields: { priority: 3 } }]);
    expect(s.task('a')?.priority).toBe(3);
    expect(s.builds).toBe(1);
    const shownTask = s.task('a');
    s.read(s.write(edit, [stored(a, { priority: 3 })]));
    expect(s.task('a')).toBe(shownTask);
    expect(s.builds).toBe(1);
    expect(s.pending.empty).toBe(true);
  });

  it('stacks edits in the order asked: the second builds on the first (tags, the lost update)', () => {
    const a = task('a', { tags: ['home'] });
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    // Each pick starts from what shows, as TagEditor does.
    const first = s.ask([{ id: 'a', fields: { tags: [...s.task('a')!.tags, 'work'] } }]);
    const second = s.ask([{ id: 'a', fields: { tags: [...s.task('a')!.tags, 'later'] } }]);
    expect(s.task('a')?.tags).toEqual(['home', 'work', 'later']);
    // The first is stored and read back; the second is still under way.
    s.read(s.write(first, [stored(a, { tags: ['home', 'work'] })]));
    expect(s.task('a')?.tags).toEqual(['home', 'work', 'later']);
    s.read(s.write(second, [stored(a, { tags: ['home', 'work', 'later'] })]));
    expect(s.task('a')?.tags).toEqual(['home', 'work', 'later']);
    expect(s.pending.empty).toBe(true);
  });

  it('a failed write shows what is stored again', () => {
    const a = task('a', { priority: 1 });
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ id: 'a', fields: { priority: 3 } }]);
    expect(s.task('a')?.priority).toBe(3);
    s.read(s.write(edit));
    expect(s.task('a')?.priority).toBe(1);
    expect(s.pending.empty).toBe(true);
  });

  it('a change from another device meanwhile shows at once; the edit’s own fields stay on top', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ id: 'a', fields: { priority: 3 } }]);
    // A sync stores the other device's title (and an older priority) before the edit is written.
    const synced = stored(a, { title: 'From the phone', priority: 1 });
    s.byId.set('a', synced);
    s.read(['a']);
    expect(s.task('a')?.title).toBe('From the phone');
    expect(s.task('a')?.priority).toBe(3);
    // The write merges onto it (its priority stamped newer): the same as shown.
    s.read(s.write(edit, [stored(synced, { priority: 3 })]));
    expect(s.task('a')).toMatchObject({ title: 'From the phone', priority: 3 });
  });

  it('a read that began before the write keeps the changes; the next one lets them go', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ id: 'a', fields: { priority: 3 } }]);
    const began = s.pending.mark;
    // That read got the record from before the write.
    const ids = s.write(edit);
    s.byId.set('a', a);
    s.read(ids, began);
    expect(s.task('a')?.priority).toBe(3);
    expect(s.pending.empty).toBe(false);
    s.byId.set('a', stored(a, { priority: 3 }));
    s.read(ids);
    expect(s.task('a')?.priority).toBe(3);
    expect(s.pending.empty).toBe(true);
  });

  it('a new record shows at once; stored, it stays; not stored, it goes', () => {
    const s = setUp([list(LIST, 'L', 'a1')]);
    const made = newRecord({ id: 'n', spaceId: LIST, keyId: `${LIST}:1` }, task('n').payload!);
    const ok = s.ask([{ record: made }]);
    expect(s.task('n')?.title).toBe('n');
    s.read(s.write(ok, [{ ...made, seq: 0 }]));
    expect(s.task('n')).toBeDefined();
    expect(s.builds).toBe(1);

    const lost = newRecord({ id: 'm', spaceId: LIST, keyId: `${LIST}:1` }, task('m').payload!);
    const failed = s.ask([{ record: lost }]);
    expect(s.task('m')).toBeDefined();
    s.read(s.write(failed));
    expect(s.task('m')).toBeUndefined();
  });

  it('a record that goes leaves at once, and comes back if it stays stored', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ gone: 'a' }]);
    expect(s.task('a')).toBeUndefined();
    s.read(s.write(edit));
    expect(s.task('a')).toBeDefined();
  });

  it('moved to another list: there at once, its copy with the read-back', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), list(OTHER, 'M', 'a2'), a]);
    const edit = s.ask([{ id: 'a', fields: { section: null }, spaceId: OTHER }]);
    expect(s.view.lists.find((l) => l.id === LIST)?.open.map((t) => t.id)).toEqual([]);
    expect(s.view.lists.find((l) => l.id === OTHER)?.open.map((t) => t.id)).toEqual(['a']);
    // The move stores a copy under a new ID and purges the old one.
    s.byId.set('b', { ...stored(a, { formerIds: ['a'] }, OTHER), id: 'b' });
    s.read([...s.write(edit, [], ['a']), 'b']);
    expect(s.view.lists.find((l) => l.id === OTHER)?.open.map((t) => t.id)).toEqual(['b']);
    expect(s.task('a')).toBeUndefined();
  });

  it('moved, its copy read while the move still copies files: one row, the copy (UKCrFhhR)', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), list(OTHER, 'M', 'a2'), a]);
    const edit = s.ask([{ id: 'a', fields: { section: null }, spaceId: OTHER }]);
    const open = (l: string) => s.view.lists.find((x) => x.id === l)?.open.map((t) => t.id);
    // The copy is stored first; the old one stays until the files are copied and it's purged.
    const b = { ...stored(a, { formerIds: ['a'] }, OTHER), id: 'b' };
    s.byId.set('b', b);
    s.read(['b']);
    expect(open(OTHER)).toEqual(['b']);
    expect(open(LIST)).toEqual([]);
    // A whole read meanwhile too.
    s.readAll();
    expect(open(OTHER)).toEqual(['b']);
    expect(open(LIST)).toEqual([]);
    // Copying the files failed: the copy is purged and the move shows nothing any more.
    s.byId.delete('b');
    s.read(['b']);
    expect(open(OTHER)).toEqual(['a']);
    s.read(s.write(edit));
    expect(open(LIST)).toEqual(['a']);
    expect(open(OTHER)).toEqual([]);
  });

  it('moved with a subtask: under its parent’s copy as soon as that is read, then its own copy', () => {
    const a = task('a');
    const k = task('k', { parent: 'a', order: 'a1' });
    const s = setUp([list(LIST, 'L', 'a1'), list(OTHER, 'M', 'a2'), a, k]);
    const edit = s.ask([
      { id: 'a', fields: { section: null, parent: null }, spaceId: OTHER },
      { id: 'k', fields: { section: null }, spaceId: OTHER },
    ]);
    const open = (l: string) => s.view.lists.find((x) => x.id === l)?.open.map((t) => t.id);
    expect(s.task('k')?.parent).toBe('a');
    // The parent's copy first (its files take a while), the subtask's after.
    s.byId.set('b', { ...stored(a, { formerIds: ['a'] }, OTHER), id: 'b' });
    s.read(['b']);
    expect(open(OTHER)).toEqual(['b', 'k']);
    expect(s.task('k')?.parent).toBe('b');
    s.readAll();
    expect(s.task('k')?.parent).toBe('b');
    s.byId.set('kk', { ...stored(k, { formerIds: ['k'], parent: 'b' }, OTHER), id: 'kk' });
    s.read(['kk']);
    expect(open(OTHER)).toEqual(['b', 'kk']);
    expect(s.task('kk')?.parent).toBe('b');
    s.read(s.write(edit, [], ['a', 'k']));
    expect(open(OTHER)).toEqual(['b', 'kk']);
    expect(open(LIST)).toEqual([]);
  });

  it('a copy read while its move is under way, then the move done: the copy stays alone', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), list(OTHER, 'M', 'a2'), a]);
    const edit = s.ask([{ id: 'a', fields: { section: null }, spaceId: OTHER }]);
    s.byId.set('b', { ...stored(a, { formerIds: ['a'] }, OTHER), id: 'b' });
    s.read(['b']);
    s.read(s.write(edit, [], ['a']));
    expect(s.view.lists.find((l) => l.id === OTHER)?.open.map((t) => t.id)).toEqual(['b']);
    expect(s.task('a')).toBeUndefined();
    expect(s.pending.empty).toBe(true);
  });

  it('a whole read keeps the changes under way on top', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    s.ask([{ id: 'a', fields: { priority: 3 } }]);
    const made = newRecord({ id: 'n', spaceId: LIST, keyId: `${LIST}:1` }, task('n').payload!);
    s.ask([{ record: made }]);
    s.readAll();
    expect(s.task('a')?.priority).toBe(3);
    expect(s.task('n')).toBeDefined();
  });

  it('a read of other records leaves the shown changes alone', () => {
    const a = task('a');
    const b = task('b');
    const s = setUp([list(LIST, 'L', 'a1'), a, b]);
    s.ask([{ id: 'a', fields: { priority: 3 } }]);
    s.byId.set('b', stored(b, { title: 'B!' }));
    s.read(['b']);
    expect(s.task('a')?.priority).toBe(3);
    expect(s.task('b')?.title).toBe('B!');
  });

  it('a read-back that differs from what showed shows what is stored', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const edit = s.ask([{ id: 'a', fields: { priority: 3 } }]);
    s.read(s.write(edit, [stored(a, { priority: 5 })]));
    expect(s.task('a')?.priority).toBe(5);
  });

  it('changes that can\u2019t be worked out are taken back, and reset drops them all', () => {
    const a = task('a');
    const s = setUp([list(LIST, 'L', 'a1'), a]);
    const broken = () => {
      throw new Error('no prediction');
    };
    expect(() => s.ask([{ id: 'a', fields: broken }])).toThrow('no prediction');
    expect(s.pending.empty).toBe(true);
    s.ask([{ id: 'a', fields: { priority: 3 } }]);
    expect(s.pending.kinds()).toEqual(['fields']);
    s.pending.reset();
    expect(s.pending.empty).toBe(true);
    s.readAll();
    expect(s.task('a')?.priority).toBeFalsy();
  });
});
