import { canonicalJson } from './canonical';
import { parseHlc } from './hlc';
import { timeOf } from './merge';
import type {
  ItemPayload,
  ListPayload,
  LogEntry,
  LogPayload,
  Payload,
  Stamped,
  Via,
} from './schema';
import type { LocalRecord } from './sync/storage';

/**
 * Activity history (docs/architecture.md, "Activity history"; decisions). The device
 * that changes a task writes what changed into a `log` record of the task's list: who, when, the
 * field, and for short values the old and new one. A chunk collects one device's changes to one
 * list and waits on the device (`HISTORY_HOLD_MS`, `HISTORY_MAX_ENTRIES`) before it's pushed, so
 * the server stores a few small records a day; after the push it never changes. What happens to
 * the list itself (created, renamed, archived, trashed) goes into the same chunks, as entries
 * with `on: 'list'` about the list's ID. History from before chunks existed is worked out from the
 * tasks and lists (created, completed, assigned, archived, deleted) and comments come from the
 * comment records, so neither is copied into a chunk.
 */

/** How long a chunk collects changes before it's pushed (unless flushed: app hidden, logout) */
export const HISTORY_HOLD_MS = 15 * 60_000;
/** A chunk with this many entries is pushed and a new one started */
export const HISTORY_MAX_ENTRIES = 200;
/** A chunk this big (JSON characters) is pushed and a new one started */
const MAX_CHUNK_CHARS = 64 * 1024;
/** Changes of the same field by the same device within this time are one entry */
const COALESCE_MS = 10 * 60_000;
/** Changes right after creating a task are part of "created" */
const CREATED_GRACE_MS = 60_000;
/** Longer values (as JSON) aren't kept, only that the field changed */
const MAX_VALUE_CHARS = 200;
/** Title snapshots are cut to this length */
const MAX_TITLE = 120;

/** Item fields whose changes are history, and whether their values are kept */
const TRACKED: Record<string, 'values' | 'changed'> = {
  title: 'values',
  start: 'values',
  deadline: 'values',
  priority: 'values',
  tags: 'values',
  assignee: 'values',
  repeat: 'values',
  section: 'values',
  parent: 'values',
  kind: 'values',
  someday: 'values',
  body: 'changed',
  checklist: 'changed',
  attachments: 'changed',
};

const DEFAULTS: Record<string, unknown> = {
  title: '',
  body: '',
  start: null,
  deadline: null,
  priority: 0,
  tags: [],
  assignee: null,
  repeat: null,
  section: null,
  parent: null,
  kind: 'task',
  someday: false,
  checklist: {},
  attachments: {},
  completedAt: null,
  cancelled: false,
  deletedAt: null,
};

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
const valueOf = (f: Record<string, unknown>, name: string) =>
  name in f ? f[name] : (DEFAULTS[name] ?? null);
const snapshot = (title: unknown) =>
  typeof title === 'string' ? title.slice(0, MAX_TITLE) : undefined;
const small = (v: unknown) => canonicalJson(v ?? null).length <= MAX_VALUE_CHARS;

/**
 * The history entries of one local write of an item record (before: undefined when new). Moves
 * come out as "created" with `formerIds`; the engine turns them into moved/movedOut.
 */
export function itemEntries(
  id: string,
  before: Payload | null | undefined,
  after: Payload,
  at: number,
): LogEntry[] {
  if (after.type !== 'item') return [];
  const a = after.fields as Record<string, unknown>;
  const title = snapshot(a.title);
  if (!before || before.type !== 'item') {
    // A repeating task's done occurrence is made done: that's its completion.
    if (a.completedAt) return [{ at, item: id, k: a.cancelled ? 'cancelled' : 'completed', title }];
    return [{ at, item: id, k: 'created', title }];
  }
  const b = before.fields as Record<string, unknown>;
  const out: LogEntry[] = [];
  const was = (name: string) => valueOf(b, name);
  const now = (name: string) => valueOf(a, name);
  // Closed as done or as won't do, or turned from one into the other while closed.
  const closed = (f: (name: string) => unknown) =>
    f('completedAt') ? (f('cancelled') ? 'cancelled' : 'completed') : null;
  if (!same(was('completedAt'), now('completedAt')) || closed(was) !== closed(now))
    out.push({ at, item: id, k: closed(now) ?? 'reopened' });
  if (!same(was('deletedAt'), now('deletedAt')))
    out.push({ at, item: id, k: now('deletedAt') ? 'deleted' : 'restored', title });
  for (const [name, keep] of Object.entries(TRACKED)) {
    const old = was(name);
    const next = now(name);
    if (same(old, next)) continue;
    const e: LogEntry = { at, item: id, k: 'set', f: name };
    if (keep === 'values' && small(old) && small(next)) {
      e.old = old;
      e.new = next;
    }
    out.push(e);
  }
  return out;
}

/** The history entries of one local write of a list record (before: undefined when new). */
export function listEntries(
  id: string,
  before: Payload | null | undefined,
  after: Payload,
  at: number,
): LogEntry[] {
  if (after.type !== 'list') return [];
  const a = after.fields;
  const title = snapshot(a.name);
  // The Inbox comes with the account.
  if (!before || before.type !== 'list')
    return a.inbox ? [] : [{ at, item: id, on: 'list', k: 'created', title }];
  const b = before.fields;
  const out: LogEntry[] = [];
  if (!!b.deletedAt !== !!a.deletedAt)
    out.push({ at, item: id, on: 'list', k: a.deletedAt ? 'deleted' : 'restored', title });
  if (!!b.archivedAt !== !!a.archivedAt)
    out.push({ at, item: id, on: 'list', k: a.archivedAt ? 'archived' : 'unarchived', title });
  if (b.name !== a.name) {
    const e: LogEntry = { at, item: id, on: 'list', k: 'set', f: 'name' };
    if (small(b.name) && small(a.name)) {
      e.old = b.name;
      e.new = a.name;
    }
    out.push(e);
  }
  return out;
}

/** The entries marked as coming through `via` (SyncEngineOptions.via); as they are without one. */
export const withVia = (entries: LogEntry[], via: Via | undefined): LogEntry[] =>
  via ? entries.map((e) => ({ ...e, via })) : entries;

/**
 * Turns entries that cancel out or repeat into fewer: what a chunk keeps. Only entries that came
 * the same way (`via`) fold together, so an AI app's change never hides inside the person's own
 * (a chunk is one engine's, and `via` is set per engine, so today they never meet; per entry so
 * it stays right if chunks are ever shared).
 */
export function appendEntries(entries: LogEntry[], add: LogEntry[]): LogEntry[] {
  const out = [...entries];
  for (const e of add) {
    const recent = (x: LogEntry, ms: number) =>
      x.item === e.item && x.via === e.via && e.at - x.at < ms;
    if (e.k === 'set') {
      // Edits right after creating it are part of creating it (a new title is its title), but
      // assigning it is news of its own.
      const made =
        e.f !== 'assignee' && out.findLast((x) => x.k === 'created' && recent(x, CREATED_GRACE_MS));
      if (made) {
        if ((e.f === 'title' || e.f === 'name') && typeof e.new === 'string')
          made.title = snapshot(e.new);
        continue;
      }
      const i = out.findLastIndex((x) => x.k === 'set' && x.f === e.f && recent(x, COALESCE_MS));
      if (i >= 0) {
        const x = out[i]!;
        const merged: LogEntry = { ...x, at: e.at };
        if ('old' in x && 'new' in e) merged.new = e.new;
        else {
          delete merged.old;
          delete merged.new;
        }
        // Changed back: nothing happened.
        if ('old' in merged && 'new' in merged && same(merged.old, merged.new)) out.splice(i, 1);
        else out[i] = merged;
        continue;
      }
    }
    // Ticked off, then turned into won't do (or back): one closing, the last one.
    if (e.k === 'completed' || e.k === 'cancelled') {
      const i = out.findLastIndex(
        (x) => (x.k === 'completed' || x.k === 'cancelled') && recent(x, COALESCE_MS),
      );
      if (i >= 0) {
        out[i] = { ...out[i]!, k: e.k, at: e.at };
        continue;
      }
    }
    // Ticked and unticked, deleted and undone: nothing happened.
    const undo: Record<string, string[]> = {
      reopened: ['completed', 'cancelled'],
      restored: ['deleted'],
      unarchived: ['archived'],
    };
    if (undo[e.k]) {
      const i = out.findLastIndex((x) => undo[e.k]!.includes(x.k) && recent(x, COALESCE_MS));
      if (i >= 0) {
        out.splice(i, 1);
        continue;
      }
    }
    out.push(e);
  }
  return out;
}

/** Whether a chunk not pushed yet should go with the next push. */
export function chunkRipe(p: LogPayload, now: number, holdMs = HISTORY_HOLD_MS): boolean {
  if (!p.entries.length) return false;
  if (p.entries.length >= HISTORY_MAX_ENTRIES) return true;
  return now - p.entries[0]!.at >= holdMs;
}

/** Whether a chunk can take more entries (else a new one is started). */
export function chunkOpen(p: LogPayload): boolean {
  return (
    p.entries.length < HISTORY_MAX_ENTRIES && JSON.stringify(p.entries).length < MAX_CHUNK_CHARS
  );
}

// Reading

export type HistoryKind =
  | 'created'
  | 'completed'
  | 'cancelled'
  | 'reopened'
  | 'deleted'
  | 'restored'
  | 'archived'
  | 'unarchived'
  | 'moved'
  | 'edited'
  | 'assigned'
  | 'comment';

/** One thing that happened, as the timeline shows it */
export interface HistoryEvent {
  /** Unique and stable, for keyed lists */
  key: string;
  /** Epoch ms */
  at: number;
  /** The user who did it; null when that isn't known (older tasks in shared lists) */
  by: string | null;
  /** The list it happened in */
  list: string;
  /** The task's ID now (a moved task's newest ID), or the list's for `on: 'list'` */
  item: string;
  /** Set when it happened to the list itself, not to a task in it */
  on?: 'list';
  kind: HistoryKind;
  /** edited: which field; with `old` and `new` when they were kept */
  field?: string;
  old?: unknown;
  new?: unknown;
  /** The title (a list's name) back then, if the entry kept it (deleted and moved tasks) */
  title?: string;
  /** moved: the list it came from, or went to */
  from?: string;
  to?: string;
  /** comment: the comment's ID */
  comment?: string;
  /** What it came through, when not the person's own hand (Via: 'mcp', an AI app) */
  via?: string;
}

const KINDS: Record<string, HistoryKind> = {
  created: 'created',
  completed: 'completed',
  cancelled: 'cancelled',
  reopened: 'reopened',
  deleted: 'deleted',
  restored: 'restored',
  archived: 'archived',
  unarchived: 'unarchived',
  moved: 'moved',
  movedOut: 'moved',
};

/** A chunk's events, cached by payload (records are replaced, never changed, when they change) */
const chunkCache = new WeakMap<LogPayload, HistoryEvent[]>();

function chunkEvents(r: LocalRecord, p: LogPayload): HistoryEvent[] {
  let events = chunkCache.get(p);
  if (events) return events;
  events = [];
  for (const [i, e] of p.entries.entries()) {
    const kind: HistoryKind | undefined =
      e.k === 'set' ? (e.f === 'assignee' ? 'assigned' : 'edited') : KINDS[e.k];
    if (!kind) continue;
    const ev: HistoryEvent = {
      key: `${r.id}:${i}`,
      at: e.at,
      by: p.by,
      list: r.spaceId,
      item: e.item,
      kind,
    };
    if (e.on === 'list') ev.on = 'list';
    if (e.f) ev.field = e.f;
    if ('old' in e) ev.old = e.old;
    if ('new' in e) ev.new = e.new;
    if (e.title !== undefined) ev.title = e.title;
    if (e.from) ev.from = e.from;
    if (e.to) ev.to = e.to;
    if (e.via) ev.via = e.via;
    events.push(ev);
  }
  chunkCache.set(p, events);
  return events;
}

/** The wall-clock part of an HLC timestamp (epoch ms) */
const hlcMs = (t: string) => {
  try {
    return parseHlc(t).wall;
  } catch {
    return 0;
  }
};
const isoMs = (iso: unknown) => (typeof iso === 'string' ? Date.parse(iso) || 0 : 0);

/**
 * What a task says about itself (who made, assigned and completed it, when it was trashed): for
 * what happened before history was kept, so each only where no chunk tells it (`logged`).
 */
function derivedEvents(
  r: LocalRecord,
  p: ItemPayload,
  logged: { has(key: string): boolean },
  soloBy: string | null,
): HistoryEvent[] {
  const f = p.fields;
  const s = p as unknown as Stamped;
  const out: HistoryEvent[] = [];
  const ids = [r.id, ...(f.formerIds ?? [])];
  const add = (
    kind: HistoryKind,
    at: number,
    by: string | null,
    extra: Partial<HistoryEvent> = {},
  ) => {
    if (at && !ids.some((id) => logged.has(`${id}:${kind}`)))
      out.push({ key: `${r.id}:~${kind}`, at, by, list: r.spaceId, item: r.id, kind, ...extra });
  };
  // Made when its oldest value was set (some value usually stays as it was made).
  let made = Infinity;
  for (const name of Object.keys(f)) made = Math.min(made, hlcMs(timeOf(s, name)));
  // A moved copy was made by the move; the task was made before (in its first list).
  if (made !== Infinity && !f.formerIds?.length) add('created', made, f.createdBy ?? soloBy);
  if (f.completedAt)
    add(f.cancelled ? 'cancelled' : 'completed', isoMs(f.completedAt), f.completedBy ?? soloBy);
  if (f.assignee && f.assignedBy)
    add('assigned', hlcMs(timeOf(s, 'assignedBy')), f.assignedBy, {
      field: 'assignee',
      new: f.assignee,
    });
  if (f.deletedAt) add('deleted', isoMs(f.deletedAt), soloBy);
  return out;
}

/** What a list says about itself (made, archived, trashed), for lists older than their history */
function derivedListEvents(
  r: LocalRecord,
  p: ListPayload,
  logged: { has(key: string): boolean },
  soloBy: string | null,
): HistoryEvent[] {
  const f = p.fields;
  const s = p as unknown as Stamped;
  const out: HistoryEvent[] = [];
  const title = snapshot(f.name);
  const add = (kind: HistoryKind, at: number) => {
    if (at && !logged.has(`${r.id}:${kind}`))
      out.push({
        key: `${r.id}:~${kind}`,
        at,
        by: soloBy,
        list: r.spaceId,
        item: r.id,
        on: 'list',
        kind,
        ...(title !== undefined ? { title } : {}),
      });
  };
  let made = Infinity;
  for (const name of Object.keys(f)) made = Math.min(made, hlcMs(timeOf(s, name)));
  if (made !== Infinity && !f.inbox) add('created', made);
  if (f.archivedAt) add('archived', isoMs(f.archivedAt));
  if (f.deletedAt) add('deleted', isoMs(f.deletedAt));
  return out;
}

export interface HistoryOptions {
  /** This user's ID: who did what happened in lists nobody else is in */
  me: string;
  /** Whether a list is shared (then older changes without an author are nobody's) */
  shared: (listId: string) => boolean;
}

/** Newest first; events at the same moment by key, so the order is stable */
const newestFirst = (a: HistoryEvent, b: HistoryEvent) => b.at - a.at || (a.key < b.key ? 1 : -1);

/**
 * Everything that happened, newest first: the log chunks, the comments, and what tasks say about
 * themselves where no chunk tells it (from before history was kept).
 */
export function historyEvents(
  records: Iterable<LocalRecord>,
  opts: HistoryOptions,
): HistoryEvent[] {
  return new HistoryIndex(opts).reset(records).events;
}

/**
 * `historyEvents`, kept up to date change by change (BEzRHnfq): a change works out again only the
 * records that changed (and the tasks whose own events a changed chunk now tells, or no longer
 * does), not every record with its history. `events` and each task's `of(id)` stay the same
 * arrays until something in them changes.
 */
export class HistoryIndex {
  readonly #opts: HistoryOptions;
  readonly #records = new Map<string, LocalRecord>();
  /** Each record's events, their tasks' IDs as they are now */
  readonly #parts = new Map<string, HistoryEvent[]>();
  /** "<item>:<kind>" told by chunks, with how many tell it */
  readonly #logged = new Map<string, number>();
  /** Former IDs of moved tasks → their ID then (the last task that names it) */
  readonly #moved = new Map<string, string>();
  /** Former IDs → every task that names it */
  readonly #claims = new Map<string, string[]>();
  #events: HistoryEvent[] = [];
  #byItem: Map<string, HistoryEvent[]> | null = null;
  /** Records whose events were worked out, all told (for tests and benches) */
  built = 0;

  constructor(opts: HistoryOptions) {
    this.#opts = opts;
  }

  /** Every event, newest first */
  get events(): HistoryEvent[] {
    return this.#events;
  }

  /** A task's (or list's) events, newest first */
  of(item: string): HistoryEvent[] {
    if (!this.#byItem) {
      this.#byItem = new Map();
      for (const e of this.#events) {
        const list = this.#byItem.get(e.item);
        if (list) list.push(e);
        else this.#byItem.set(e.item, [e]);
      }
    }
    return this.#byItem.get(item) ?? NONE;
  }

  /** Starts over with these records */
  reset(records: Iterable<LocalRecord>): this {
    this.#records.clear();
    this.#parts.clear();
    this.#logged.clear();
    this.#moved.clear();
    this.#claims.clear();
    for (const r of records) {
      this.#records.set(r.id, r);
      this.#note(r, 1);
      for (const old of formerIds(r)) {
        this.#moved.set(old, r.id);
        this.#claims.set(old, [...(this.#claims.get(old) ?? []), r.id]);
      }
    }
    const events: HistoryEvent[] = [];
    for (const r of this.#records.values()) {
      const part = this.#build(r);
      if (part.length) this.#parts.set(r.id, part);
      for (const e of part) events.push(e);
    }
    this.#events = events.sort(newestFirst);
    this.#byItem = null;
    return this;
  }

  /** These records changed (or came), those went */
  update(changed: Iterable<LocalRecord>, removed: Iterable<string> = []): this {
    const before = new Map<string, LocalRecord | undefined>();
    const flipped = new Set<string>();
    let remap = false;
    const take = (id: string, r: LocalRecord | undefined) => {
      const old = this.#records.get(id);
      if (old === r) return;
      if (!before.has(id)) before.set(id, old);
      if (formerIds(old).join() !== formerIds(r).join()) remap = true;
      if (old) this.#note(old, -1, flipped);
      if (r) {
        this.#records.set(id, r);
        this.#note(r, 1, flipped);
      } else this.#records.delete(id);
    };
    for (const r of changed) take(r.id, r);
    for (const id of removed) take(id, undefined);
    if (!before.size) return this;
    // A task moved again (or a move undone): every event's task ID may be another now.
    if (remap) return this.reset([...this.#records.values()]);
    // What tasks and lists say about themselves goes by what chunks tell.
    const touched = new Set(before.keys());
    for (const key of flipped) {
      const item = key.slice(0, key.lastIndexOf(':'));
      touched.add(item);
      for (const id of this.#claims.get(item) ?? []) touched.add(id);
    }
    const stale = new Set<HistoryEvent>();
    const fresh: HistoryEvent[] = [];
    for (const id of touched) {
      const r = this.#records.get(id);
      const old = this.#parts.get(id) ?? NONE;
      const part = r ? this.#build(r) : NONE;
      // Unchanged (a title edited, a chunk telling something else): the same events stay.
      if (samePart(old, part)) continue;
      for (const e of old) stale.add(e);
      if (part.length) this.#parts.set(id, part);
      else this.#parts.delete(id);
      for (const e of part) fresh.push(e);
    }
    if (!stale.size && !fresh.length) return this;
    fresh.sort(newestFirst);
    this.#events = merge(
      stale.size ? this.#events.filter((e) => !stale.has(e)) : this.#events,
      fresh,
    );
    if (this.#byItem) {
      const items = new Set<string>();
      for (const e of stale) items.add(e.item);
      for (const e of fresh) items.add(e.item);
      for (const item of items) {
        const kept = (this.#byItem.get(item) ?? NONE).filter((e) => !stale.has(e));
        const list = merge(
          kept,
          fresh.filter((e) => e.item === item),
        );
        if (list.length) this.#byItem.set(item, list);
        else this.#byItem.delete(item);
      }
    }
    return this;
  }

  /** Counts what a chunk tells in or out; `flipped`: what's told now and wasn't, or the other way */
  #note(r: LocalRecord, by: 1 | -1, flipped?: Set<string>) {
    const p = r.payload;
    if (p?.type !== 'log') return;
    for (const e of chunkEvents(r, p)) {
      const key = `${e.item}:${e.kind}`;
      const n = (this.#logged.get(key) ?? 0) + by;
      if (n > 0) this.#logged.set(key, n);
      else this.#logged.delete(key);
      if (n === 0 || (n === 1 && by === 1)) flipped?.add(key);
    }
  }

  /** A record's events, their tasks' IDs as they are now */
  #build(r: LocalRecord): HistoryEvent[] {
    const p = r.payload;
    if (!p) return NONE;
    this.built++;
    const solo = () => (this.#opts.shared(r.spaceId) ? null : this.#opts.me);
    const logged = this.#logged;
    let events: HistoryEvent[];
    if (p.type === 'log') events = chunkEvents(r, p);
    else if (p.type === 'item') events = derivedEvents(r, p, logged, solo());
    else if (p.type === 'list') events = derivedListEvents(r, p, logged, solo());
    else if (p.type === 'comment' && !p.fields.deletedAt) {
      const f = p.fields;
      events = [
        {
          key: r.id,
          at: isoMs(f.createdAt),
          by: f.author,
          list: r.spaceId,
          item: f.item,
          kind: 'comment',
          comment: r.id,
          ...(f.via ? { via: f.via } : {}),
        },
      ];
    } else return NONE;
    return events.map((e) => {
      const item = e.on ? e.item : this.#current(e.item);
      return item === e.item ? e : { ...e, item };
    });
  }

  #current(id: string): string {
    for (let i = 0, next = this.#moved.get(id); next && i < 20; i++, next = this.#moved.get(id))
      id = next;
    return id;
  }
}

const NONE: HistoryEvent[] = [];

const formerIds = (r: LocalRecord | undefined): readonly string[] =>
  (r?.payload?.type === 'item' && r.payload.fields.formerIds) || NONE_IDS;
const NONE_IDS: readonly string[] = [];

/** The same events, field by field */
function samePart(a: HistoryEvent[], b: HistoryEvent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    const keys = Object.keys(x) as (keyof HistoryEvent)[];
    if (keys.length !== Object.keys(y).length || keys.some((k) => x[k] !== y[k])) return false;
  }
  return true;
}

/** Two lists newest first, as one */
function merge(a: HistoryEvent[], b: HistoryEvent[]): HistoryEvent[] {
  if (!b.length) return a.slice();
  if (!a.length) return b;
  const out: HistoryEvent[] = new Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length)
    out[k++] = newestFirst(a[i]!, b[j]!) <= 0 ? a[i++]! : b[j++]!;
  while (i < a.length) out[k++] = a[i++]!;
  while (j < b.length) out[k++] = b[j++]!;
  return out;
}
