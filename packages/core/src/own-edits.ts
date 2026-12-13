import { canonicalJson } from './canonical';
import type { HistoryKind } from './history';
import { parseHlc } from './hlc';
import { timeOf } from './merge';
import type { ItemPayload, Payload } from './schema';
import type { Received } from './sync/engine';
import { currentTime } from './host';

/**
 * The user's own edits from another of their devices, just made (task UP20BhiJ): a
 * card on the other devices that are open says what changed. Worked out on each device from what
 * a sync brings in, so the server learns nothing new: every value's HLC timestamp ends in the ID
 * of the device that wrote it, and each device lists itself in the personal space (device
 * records, `registerDevice`), which only the user's own devices can write to. A value stamped by
 * one of those is the user's, from elsewhere; other members' and agents' edits aren't.
 *
 * Only meaningful edits (title, description, dates, reminders, priority, tags, section,
 * assignee, done, trash, new, moved, the user's comments), and only live ones: a device that
 * catches up after a while says nothing (catch-up syncs stay silent).
 */

/** The task fields whose change is worth telling */
export const OWN_EDIT_FIELDS = [
  'title',
  'body',
  'start',
  'deadline',
  'reminders',
  'repeat',
  'priority',
  'tags',
  'section',
  'assignee',
] as const;

/** How old an edit may be when it arrives here and still count as "right now" */
export const OWN_EDIT_LIVE_MS = 2 * 60_000;

/** One thing that changed, in the history's terms (lib/history.ts on the web describes it) */
export interface OwnChange {
  kind: HistoryKind;
  /** edited and assigned: which field, with its values before and after */
  field?: string;
  old?: unknown;
  new?: unknown;
  /** moved: the list it went to */
  to?: string;
}

export interface OwnEdit {
  /** The device it was made on (its ID, as in the view's `devices`) */
  device: string;
  listId: string;
  itemId: string;
  /** When it was made there (ms) */
  at: number;
  changes: OwnChange[];
}

const parts = (ts: string) => {
  try {
    return parseHlc(ts);
  } catch {
    return null;
  }
};

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * The edits in records a sync brought in that one of the user's other devices (`devices`, not
 * `here`) made within `liveMs` of `now`, and not before `since` (ms; when the app opened here: what
 * a first sync brings in is catch-up, however new). One per record, its newest change's device
 * and time.
 */
export function ownEditsFrom(
  received: Received[],
  devices: ReadonlyMap<string, string>,
  here: string,
  now = currentTime(),
  liveMs = OWN_EDIT_LIVE_MS,
  since = 0,
): OwnEdit[] {
  const from = Math.max(now - liveMs, since);
  /** The device and time of a stamp, when it's one of the user's others and live */
  const own = (ts: string) => {
    const p = ts ? parts(ts) : null;
    if (!p || p.device === here || !devices.has(p.device)) return null;
    if (p.wall < from) return null;
    return p;
  };
  const out: OwnEdit[] = [];
  for (const { spaceId, id, before, after } of received) {
    if (after.type === 'item') {
      const edit = itemEdit(spaceId, id, before, after, own);
      if (edit) out.push(edit);
      continue;
    }
    if (after.type === 'comment') {
      const f = after.fields;
      if (before || f.deletedAt) continue;
      const p = own(after.t);
      // A moved task's comments are copies with their first time: not new.
      if (!p || Date.parse(f.createdAt) < from) continue;
      out.push({
        device: p.device,
        listId: spaceId,
        itemId: f.item,
        at: p.wall,
        changes: [{ kind: 'comment' }],
      });
    }
  }
  return out;
}

function itemEdit(
  spaceId: string,
  id: string,
  before: Payload | null,
  after: ItemPayload,
  own: (ts: string) => { device: string; wall: number } | null,
): OwnEdit | null {
  const f = after.fields;
  const edit = (p: { device: string; wall: number }, changes: OwnChange[]): OwnEdit => ({
    device: p.device,
    listId: spaceId,
    itemId: id,
    at: p.wall,
    changes,
  });
  if (before?.type !== 'item') {
    // New here: made on that device, or moved there from another list (a copy, which keeps its
    // values' times: the move's is formerIds').
    const p = own(timeOf(after, f.formerIds?.length ? 'formerIds' : 'title'));
    if (!p || f.deletedAt) return null;
    if (f.formerIds?.length) return edit(p, [{ kind: 'moved', to: spaceId }]);
    // A repeating task's done occurrence.
    if (f.completedAt) return edit(p, [{ kind: f.cancelled ? 'cancelled' : 'completed' }]);
    return edit(p, [{ kind: 'created' }]);
  }
  const was = before.fields;
  const changes: OwnChange[] = [];
  let newest: { device: string; wall: number; ts: string } | null = null;
  const changed = (name: string, a: unknown, b: unknown) => {
    const ts = timeOf(after, name);
    if (ts <= timeOf(before, name) || same(a, b)) return false;
    const p = own(ts);
    if (!p) return false;
    if (!newest || ts > newest.ts) newest = { ...p, ts };
    return true;
  };
  if (changed('completedAt', was.completedAt, f.completedAt))
    changes.push({
      kind: f.completedAt ? (f.cancelled ? 'cancelled' : 'completed') : 'reopened',
    });
  if (changed('deletedAt', was.deletedAt, f.deletedAt))
    changes.push({ kind: f.deletedAt ? 'deleted' : 'restored' });
  for (const name of OWN_EDIT_FIELDS) {
    const a = (was as Record<string, unknown>)[name];
    const b = (f as Record<string, unknown>)[name];
    if (changed(name, a, b))
      changes.push({
        kind: name === 'assignee' ? 'assigned' : 'edited',
        field: name,
        old: a ?? null,
        new: b ?? null,
      });
  }
  return newest && changes.length ? edit(newest, changes) : null;
}

/**
 * Edits folded together (edits a few seconds apart are one card): by task, in the order they
 * first came, each field's first value before and last after. A change undone in the meantime
 * (Fri → Tue → Fri) is left out; a task's last device and time count.
 */
export function foldOwnEdits(edits: OwnEdit[]): OwnEdit[] {
  const byTask = new Map<string, OwnEdit>();
  for (const e of edits) {
    const had = byTask.get(e.itemId);
    if (!had) {
      byTask.set(e.itemId, { ...e, changes: [...e.changes] });
      continue;
    }
    const changes = had.changes;
    for (const c of e.changes) {
      const key = changeKey(c);
      const i = changes.findIndex((x) => changeKey(x) === key);
      if (i < 0) changes.push(c);
      else if (c.kind === 'edited' || c.kind === 'assigned')
        changes[i] = { ...changes[i]!, new: c.new };
      // Done and undone again (or trashed and restored): back where it was.
      else if (undoes(changes[i]!, c)) changes.splice(i, 1);
      else changes[i] = c;
    }
    had.device = e.device;
    had.at = Math.max(had.at, e.at);
  }
  return [...byTask.values()].map((e) => ({ ...e, changes: settle(e.changes) }));
}

const DONE = new Set<HistoryKind>(['completed', 'cancelled']);

/** Whether `b` takes back `a` (done, then open again; trashed, then restored) */
const undoes = (a: OwnChange, b: OwnChange) =>
  a.kind === 'deleted' || a.kind === 'restored'
    ? a.kind !== b.kind
    : DONE.has(a.kind) !== DONE.has(b.kind);

/** A field back where it was: nothing to tell */
function settle(changes: OwnChange[]): OwnChange[] {
  return changes.filter((c) => !('new' in c) || !same(c.old, c.new));
}

const changeKey = (c: OwnChange) =>
  c.kind === 'edited' || c.kind === 'assigned'
    ? `f:${c.field}`
    : c.kind === 'completed' || c.kind === 'cancelled' || c.kind === 'reopened'
      ? 'done'
      : c.kind === 'deleted' || c.kind === 'restored'
        ? 'trash'
        : c.kind;
