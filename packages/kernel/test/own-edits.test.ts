import { describe, expect, it } from 'vitest';
import { formatHlc } from '@ensydo/kernel';
import { foldOwnEdits, ownEditsFrom, OWN_EDIT_LIVE_MS } from '@ensydo/kernel';
import type { OwnEdit } from '../src/types/own-edits';
import type { Payload } from '../src/types/schema';
import type { Received } from '../src/types/sync/engine';

const LIST = 'list';
const TASK = 'task';
const NOW = Date.parse('2026-10-29T10:00:00Z');
const PHONE = 'phone00001';
const HERE = 'laptop0001';
const ANNS = 'anns000001';
const DEVICES = new Map([
  [PHONE, 'Android app'],
  [HERE, 'Firefox · Windows'],
]);
const at = (ms: number, device = PHONE) => formatHlc({ wall: ms, counter: 0, device });
const OLD = at(NOW - 3_600_000);

function item(fields: Record<string, unknown>, ts: Record<string, string> = {}): Payload {
  return {
    type: 'item',
    schema: 4,
    t: OLD,
    ...(Object.keys(ts).length ? { ts } : {}),
    fields: { title: 'Call the plumber', order: 'a0', ...fields },
  } as Payload;
}

const got = (before: Payload | null, after: Payload, id = TASK): Received => ({
  spaceId: LIST,
  id,
  before,
  after,
});

const edits = (received: Received[]) => ownEditsFrom(received, DEVICES, HERE, NOW);

describe('ownEditsFrom', () => {
  it('tells which meaningful fields another of my devices just changed, old → new', () => {
    const before = item({ priority: 0, start: { date: '2026-10-27' } });
    const after = item(
      { priority: 3, start: { date: '2026-10-30' }, order: 'b0' },
      { priority: at(NOW - 1000), start: at(NOW - 2000), order: at(NOW - 1000) },
    );
    expect(edits([got(before, after)])).toEqual([
      {
        device: PHONE,
        listId: LIST,
        itemId: TASK,
        at: NOW - 1000,
        changes: [
          {
            kind: 'edited',
            field: 'start',
            old: { date: '2026-10-27' },
            new: { date: '2026-10-30' },
          },
          { kind: 'edited', field: 'priority', old: 0, new: 3 },
        ],
      },
    ]);
  });

  it("leaves out others' edits, this device's, old ones (catch-up) and reorders", () => {
    const before = item({ priority: 0 });
    const by = (ts: string) => item({ priority: 3 }, { priority: ts });
    expect(edits([got(before, by(at(NOW - 1000, ANNS)))])).toEqual([]);
    expect(edits([got(before, by(at(NOW - 1000, HERE)))])).toEqual([]);
    expect(edits([got(before, by(at(NOW - OWN_EDIT_LIVE_MS - 1)))])).toEqual([]);
    expect(edits([got(before, item({ order: 'b0' }, { order: at(NOW) }))])).toEqual([]);
    // Same value, newer stamp (written again): nothing changed.
    expect(edits([got(before, item({ priority: 0 }, { priority: at(NOW) }))])).toEqual([]);
    // Made before the app opened here (a first sync's catch-up).
    expect(
      ownEditsFrom(
        [got(before, by(at(NOW - 1000)))],
        DEVICES,
        HERE,
        NOW,
        OWN_EDIT_LIVE_MS,
        NOW - 500,
      ),
    ).toEqual([]);
    // A garbled stamp is no one's.
    expect(edits([got(before, by('nope'))])).toEqual([]);
  });

  it('done, reopened, trashed, restored, new, moved here, a done occurrence', () => {
    const kinds = (r: Received) => edits([r]).flatMap((e) => e.changes.map((c) => c.kind));
    const open = item({});
    const done = item({ completedAt: '2026-10-29T10:00:00Z' }, { completedAt: at(NOW) });
    expect(kinds(got(open, done))).toEqual(['completed']);
    expect(
      kinds(got(open, item({ completedAt: 'x', cancelled: true }, { completedAt: at(NOW) }))),
    ).toEqual(['cancelled']);
    expect(
      kinds(got(item({ completedAt: 'x' }), item({ completedAt: null }, { completedAt: at(NOW) }))),
    ).toEqual(['reopened']);
    expect(kinds(got(open, item({ deletedAt: 'x' }, { deletedAt: at(NOW) })))).toEqual(['deleted']);
    expect(
      kinds(got(item({ deletedAt: 'x' }), item({ deletedAt: null }, { deletedAt: at(NOW) }))),
    ).toEqual(['restored']);
    const fresh = (fields: Record<string, unknown>) =>
      ({ ...(item(fields) as object), t: at(NOW) }) as Payload;
    expect(kinds(got(null, fresh({})))).toEqual(['created']);
    expect(edits([got(null, fresh({ formerIds: ['old'] }))])[0]!.changes).toEqual([
      { kind: 'moved', to: LIST },
    ]);
    expect(kinds(got(null, fresh({ completedAt: 'x' })))).toEqual(['completed']);
    expect(kinds(got(null, fresh({ completedAt: 'x', cancelled: true })))).toEqual(['cancelled']);
    expect(kinds(got(null, fresh({ deletedAt: 'x' })))).toEqual([]);
    expect(kinds(got(null, item({})))).toEqual([]); // made long ago
  });

  it("a moved copy is told by its move's time, not its values' (iTyjV347: a copy keeps those)", () => {
    // Moved just now on the phone: only formerIds is new, the title is as old as the task.
    const moved = item({ formerIds: ['old'] }, { formerIds: at(NOW - 1000) });
    expect(edits([got(null, moved)])).toEqual([
      {
        device: PHONE,
        listId: LIST,
        itemId: TASK,
        at: NOW - 1000,
        changes: [{ kind: 'moved', to: LIST }],
      },
    ]);
    // Moved long ago (a catch-up), with a title just changed on the phone: nothing to tell.
    const old = item({ formerIds: ['old'] }, { title: at(NOW - 1000) });
    expect(edits([got(null, old)])).toEqual([]);
  });

  it('assignee changes are "assigned"', () => {
    expect(
      edits([got(item({}), item({ assignee: 'ann' }, { assignee: at(NOW) }))])[0]!.changes,
    ).toEqual([{ kind: 'assigned', field: 'assignee', old: null, new: 'ann' }]);
  });

  it("my new comments from another device; not copies of a moved task's, not deleted ones", () => {
    const comment = (createdAt: number, extra: Record<string, unknown> = {}) =>
      ({
        type: 'comment',
        schema: 4,
        t: at(NOW),
        fields: {
          item: TASK,
          body: 'hi',
          author: 'me',
          createdAt: new Date(createdAt).toISOString(),
          ...extra,
        },
      }) as Payload;
    expect(edits([got(null, comment(NOW), 'c1')])).toEqual([
      { device: PHONE, listId: LIST, itemId: TASK, at: NOW, changes: [{ kind: 'comment' }] },
    ]);
    expect(edits([got(null, comment(NOW - 86_400_000), 'c1')])).toEqual([]);
    expect(edits([got(null, comment(NOW, { deletedAt: 'x' }), 'c1')])).toEqual([]);
    expect(edits([got(comment(NOW), comment(NOW, { body: 'edit' }), 'c1')])).toEqual([]);
    // Other records: nothing.
    expect(
      edits([
        got(null, {
          type: 'list',
          schema: 4,
          t: at(NOW),
          fields: { name: 'x', order: 'a0' },
        } as Payload),
      ]),
    ).toEqual([]);
  });
});

describe('foldOwnEdits', () => {
  const e = (itemId: string, changes: OwnEdit['changes'], at = NOW): OwnEdit => ({
    device: PHONE,
    listId: LIST,
    itemId,
    at,
    changes,
  });

  it('by task, first value before and last after; a field back where it was drops out', () => {
    const folded = foldOwnEdits([
      e('a', [{ kind: 'edited', field: 'start', old: 'Tue', new: 'Wed' }]),
      e('b', [{ kind: 'completed' }]),
      e('a', [{ kind: 'edited', field: 'start', old: 'Wed', new: 'Fri' }], NOW + 2000),
      e('a', [{ kind: 'edited', field: 'priority', old: 0, new: 3 }]),
      e('a', [{ kind: 'edited', field: 'priority', old: 3, new: 0 }]),
    ]);
    expect(folded).toEqual([
      e('a', [{ kind: 'edited', field: 'start', old: 'Tue', new: 'Fri' }], NOW + 2000),
      e('b', [{ kind: 'completed' }]),
    ]);
  });

  it('done and undone, trashed and restored, cancel out; done twice stays done', () => {
    expect(
      foldOwnEdits([
        e('a', [{ kind: 'completed' }]),
        e('a', [{ kind: 'reopened' }]),
        e('a', [{ kind: 'deleted' }]),
        e('a', [{ kind: 'restored' }]),
      ])[0]!.changes,
    ).toEqual([]);
    expect(
      foldOwnEdits([e('a', [{ kind: 'completed' }]), e('a', [{ kind: 'cancelled' }])])[0]!.changes,
    ).toEqual([{ kind: 'cancelled' }]);
  });
});
