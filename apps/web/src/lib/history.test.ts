import type { HistoryEvent, LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import {
  tasksToRead,
  describe as describeEvent,
  FILTER_KINDS,
  filterKind,
  historyIndex,
  kindLabel,
  type HistorySource,
  runSummary,
  withoutAreasMade,
} from './history';

const at = new Date(2026, 9, 22, 12).getTime();
let n = 0;
const ev = (item: string, by: string | null, ago: number, extra: Partial<HistoryEvent> = {}) =>
  ({
    key: `k${n++}`,
    at: at - ago,
    by,
    list: 'L',
    item,
    kind: 'edited',
    ...extra,
  }) as HistoryEvent;

describe('runSummary', () => {
  it('says the actions oldest first, the same one with a count', () => {
    expect(
      runSummary([
        'Renamed',
        'Moved to Review',
        'Description edited',
        'Commented',
        'Description edited',
      ]),
    ).toBe('Renamed, moved to Review, description edited ×2, commented');
  });
});

describe('describe', () => {
  const names: Record<string, string> = { s1: 'Doing', s2: 'Review' };
  const d = {
    listName: () => 'L',
    personName: () => null,
    sectionName: (id: string) => names[id] ?? null,
    me: 'me',
  };
  const moved = (old: unknown, to: unknown) =>
    describeEvent(ev('t', 'u', 0, { field: 'section', old, new: to }), d).action;

  it('says which section a task left and which it went to', () => {
    expect(moved('s1', 's2')).toBe('Moved from “Doing” → “Review”');
    expect(moved(null, 's2')).toBe('Moved from No section → “Review”');
    expect(moved('gone', 's1')).toBe('Moved from a deleted section → “Doing”');
  });
  it('only says it moved without the values', () => {
    expect(describeEvent(ev('t', 'u', 0, { field: 'section' }), d).action).toBe('Section changed');
  });
});

describe('describe, every kind of event', () => {
  const d = {
    listName: (id: string) => (id === 'L2' ? 'Work' : null),
    personName: (id: string) => (id === 'ann' ? 'Ann' : null),
    me: 'me',
  };
  const say = (extra: Partial<HistoryEvent>) => describeEvent(ev('t', 'u', 0, extra), d);
  const action = (extra: Partial<HistoryEvent>) => say(extra).action;
  const detail = (extra: Partial<HistoryEvent>) => say(extra).detail;

  it('names what happened to a task', () => {
    expect(action({ kind: 'created' })).toBe('Created');
    expect(action({ kind: 'completed' })).toBe('Completed');
    expect(action({ kind: 'cancelled' })).toBe('Won’t do');
    expect(action({ kind: 'reopened' })).toBe('Reopened');
    expect(action({ kind: 'deleted' })).toBe('Moved to the trash');
    expect(action({ kind: 'restored' })).toBe('Restored from the trash');
    expect(action({ kind: 'comment' })).toBe('Commented');
    expect(say({ kind: 'created' }).detail).toBeNull();
  });

  it('names the list a task moved to or from, unless this user can’t see it', () => {
    expect(action({ kind: 'moved', to: 'L2' })).toBe('Moved to Work');
    expect(action({ kind: 'moved', from: 'L2' })).toBe('Moved here from Work');
    expect(action({ kind: 'moved', to: 'secret' })).toBe('Moved to another list');
    expect(action({ kind: 'moved' })).toBe('Moved here from another list');
  });

  it('says whom a task was assigned to', () => {
    expect(action({ kind: 'assigned', new: 'ann' })).toBe('Assigned to Ann');
    expect(action({ kind: 'assigned', new: 'me' })).toBe('Assigned to you');
    expect(action({ kind: 'assigned', new: 'stranger' })).toBe('Assigned to Someone');
    expect(action({ kind: 'assigned', new: null })).toBe('Unassigned');
  });

  it('names what happened to a list', () => {
    const list = (extra: Partial<HistoryEvent>) => action({ on: 'list', ...extra });
    expect(list({ kind: 'created' })).toBe('List created');
    expect(list({ kind: 'deleted' })).toBe('List moved to the trash');
    expect(list({ kind: 'restored' })).toBe('List restored from the trash');
    expect(list({ kind: 'archived' })).toBe('List archived');
    expect(list({ kind: 'unarchived' })).toBe('List taken out of the archive');
    expect(list({ kind: 'edited', field: 'color' })).toBe('Changed');
    expect(list({ kind: 'moved' })).toBe('Changed');
    expect(say({ on: 'list', kind: 'edited', field: 'name', old: 'A', new: 'B' })).toEqual({
      action: 'List renamed',
      detail: '“A” → “B”',
    });
    expect(say({ on: 'list', kind: 'edited', field: 'name' }).detail).toBeNull();
    // Archiving a task's list shows on the task as the list's.
    expect(action({ kind: 'archived' })).toBe('List archived');
  });

  it('names what happened to an area as an area’s, and leaves out areas being made', () => {
    const area = (extra: Partial<HistoryEvent>) =>
      describeEvent(ev('A1', 'me', 0, { on: 'list', ...extra }), {
        ...d,
        isArea: (id) => id === 'A1',
      }).action;
    expect(area({ kind: 'created' })).toBe('Area created');
    expect(area({ kind: 'deleted' })).toBe('Area moved to the trash');
    expect(area({ kind: 'archived' })).toBe('Area archived');
    expect(area({ kind: 'edited', field: 'name', old: 'A', new: 'B' })).toBe('Area renamed');
    const events = [
      ev('A1', 'me', 0, { on: 'list', kind: 'created' }),
      ev('A1', 'me', 1, { on: 'list', kind: 'archived' }),
      ev('L1', 'me', 2, { on: 'list', kind: 'created' }),
      ev('t', 'me', 3, { kind: 'created' }),
    ];
    expect(withoutAreasMade(events, (id) => id === 'A1').map((e) => [e.item, e.kind])).toEqual([
      ['A1', 'archived'],
      ['L1', 'created'],
      ['t', 'created'],
    ]);
  });

  it('shows a renamed title as plain text, old and new', () => {
    expect(say({ field: 'title', old: '[Doc](https://x.test)', new: '' })).toEqual({
      action: 'Renamed',
      detail: '“Doc” → “Untitled”',
    });
    expect(detail({ field: 'title' })).toBeNull();
  });

  it('shows changed dates and priorities', () => {
    const due = detail({ field: 'start', old: null, new: { date: '2027-03-04', time: null } });
    expect(due).toMatch(/^none → .+/);
    expect(action({ field: 'due' })).toBe('Date changed');
    expect(
      detail({ field: 'deadline', old: { date: '2027-03-04', time: null }, new: null }),
    ).toMatch(/ → none$/);
    expect(action({ field: 'deadline' })).toBe('Deadline changed');
    expect(say({ field: 'priority', old: 0, new: 3 })).toEqual({
      action: 'Priority changed',
      detail: 'No priority → High',
    });
  });

  it('lists the tags added and taken away', () => {
    expect(say({ field: 'tags', old: ['a', 'b'], new: ['b', 'c'] })).toEqual({
      action: 'Tags changed',
      detail: '+#c −#a',
    });
    expect(detail({ field: 'tags', old: null, new: ['x'] })).toBe('+#x');
    expect(detail({ field: 'tags', old: ['x'], new: ['x'] })).toBeNull();
    expect(detail({ field: 'tags' })).toBeNull();
  });

  it('shows a new repeat, none, or nothing for one it can’t read', () => {
    expect(detail({ field: 'repeat', old: null, new: { freq: 'daily', interval: 1 } })).toBe(
      'Daily',
    );
    expect(detail({ field: 'repeat', old: null, new: { freq: 'hourly', interval: 1 } })).toBeNull();
    expect(detail({ field: 'repeat', old: { freq: 'daily', interval: 1 }, new: null })).toBe(
      'none',
    );
    expect(detail({ field: 'repeat' })).toBeNull();
    expect(action({ field: 'repeat' })).toBe('Repeat changed');
  });

  it('names the other fields', () => {
    expect(action({ field: 'body' })).toBe('Description edited');
    expect(action({ field: 'parent' })).toBe('Parent task changed');
    expect(action({ field: 'kind', new: 'note' })).toBe('Turned into a note');
    expect(action({ field: 'kind', new: 'task' })).toBe('Turned into a task');
    expect(action({ field: 'someday', new: true })).toBe('Put off to Someday');
    expect(action({ field: 'someday', new: false })).toBe('Taken out of Someday');
    expect(action({ field: 'checklist' })).toBe('Checklist changed');
    expect(action({ field: 'attachments' })).toBe('Attachments changed');
    expect(action({ field: 'duration' })).toBe('Changed');
    // Without section names: only that it changed.
    expect(action({ field: 'section', old: 's1', new: 's2' })).toBe('Section changed');
  });
});

describe('the timeline’s filter', () => {
  it('puts every kind of event under one of its kinds', () => {
    expect(filterKind('reopened')).toBe('completed');
    expect(filterKind('cancelled')).toBe('completed');
    expect(filterKind('restored')).toBe('deleted');
    expect(filterKind('archived')).toBe('edited');
    expect(filterKind('unarchived')).toBe('edited');
    for (const k of FILTER_KINDS) expect(filterKind(k)).toBe(k);
  });

  it('names its kinds', () => {
    expect(FILTER_KINDS.map(kindLabel)).toEqual([
      'Created',
      'Completed',
      'Edited',
      'Assigned',
      'Moved',
      'Deleted',
      'Comments',
    ]);
  });
});

describe('historyIndex', () => {
  const comment = (id: string, on: string, ms: number) =>
    ({
      id,
      spaceId: 'L',
      keyId: 'L:1',
      seq: 1,
      dirty: false,
      rev: 1,
      synced: null,
      pending: null,
      payload: {
        type: 'comment',
        schema: 4,
        t: '000000000000a0000',
        fields: { item: on, author: 'bob', body: 'hi', createdAt: new Date(ms).toISOString() },
      },
    }) as unknown as LocalRecord;
  /** LocalData's side: records, a version, and what each read changed (null: all read again) */
  function source() {
    const byId = new Map<string, LocalRecord>();
    const changes: { version: number; changed: LocalRecord[]; removed: string[] | null }[] = [];
    const src = {
      records: [] as LocalRecord[],
      version: 0,
      changesSince(v: number) {
        const out = changes.filter((c) => c.version > v);
        if (out.some((c) => !c.removed) || out.length !== src.version - v) return null;
        return out.map((c) => ({ changed: c.changed, removed: c.removed! }));
      },
      read(changed: LocalRecord[], removed: string[] = [], whole = false) {
        for (const r of changed) byId.set(r.id, r);
        for (const id of removed) byId.delete(id);
        src.records = [...byId.values()];
        changes.push({ version: ++src.version, changed, removed: whole ? null : removed });
      },
    };
    return src;
  }

  it('follows reads change by change, and starts over after a whole read', () => {
    const src = source();
    src.read([comment('c1', 't1', at), comment('c2', 't2', at + 1)], [], true);
    const index = historyIndex(src satisfies HistorySource, 'me', []);
    expect(index.events.map((e) => e.key)).toEqual(['c2', 'c1']);
    const built = index.built;

    // Two reads before anything looks again: both applied, only their records worked out
    src.read([comment('c3', 't1', at + 2)]);
    src.read([], ['c2']);
    expect(historyIndex(src, 'me', [])).toBe(index);
    expect(index.built - built).toBe(1);
    expect(index.events.map((e) => e.key)).toEqual(['c3', 'c1']);
    expect(index.of('t1').map((e) => e.key)).toEqual(['c3', 'c1']);

    // All read again: a new index from the records
    src.read([comment('c4', 't4', at + 3)], [], true);
    const again = historyIndex(src, 'me', []);
    expect(again).not.toBe(index);
    expect(again.events.map((e) => e.key)).toEqual(['c4', 'c3', 'c1']);

    // Other people sharing: worked out anew too (whose an older change was depends on it)
    expect(historyIndex(src, 'me', ['L'])).not.toBe(again);
  });
});

describe('tasksToRead', () => {
  const ev = (item: string, on?: string) =>
    ({ item, on, k: 'set', at: 1 }) as unknown as HistoryEvent;
  it("names the tasks events are about that aren't in the view, each once, never lists", () => {
    const asked = new Set<string>();
    const has = (id: string) => id === 'shown';
    expect(
      tasksToRead([ev('old'), ev('shown'), ev('old'), ev('L', 'list'), ev('gone')], has, asked),
    ).toEqual(['old', 'gone']);
    // Asked again (a deleted one is still missing): not again.
    expect(tasksToRead([ev('old'), ev('gone'), ev('older')], has, asked)).toEqual(['older']);
  });
});
