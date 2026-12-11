/**
 * Writing fields and entries: fresh HLC stamps, defaults left out, tombstones for pruned entries.
 * Split out of repo.ts, which re-exports all of them.
 */
import { FIELD_DEFAULTS, type Stamped, type FieldPayload, type Payload } from '../schema';
import { canonicalJson } from '../canonical';
import { setEntry, setFields } from '../merge';
import type { SyncEngine } from '../sync/engine';

/**
 * Fields written even at their default: a list's `forRoutine`, whose absence means "made before
 * the mark, or by an older app version" (markRoutineLists guesses only those).
 */
const KEPT_AT_DEFAULT = new Set(['forRoutine']);

const isDefault = (defaults: object, k: string, v: unknown) =>
  !KEPT_AT_DEFAULT.has(k) &&
  k in defaults &&
  canonicalJson(v) === canonicalJson((defaults as Record<string, unknown>)[k]);

/** A new record's or entry's values, all stamped `t`; those at their default are left out. */
export function fresh<F extends object>(values: object, t: string, defaults: object): Stamped<F> {
  const fields = Object.fromEntries(
    Object.entries(values).filter(([k, v]) => v !== undefined && !isDefault(defaults, k, v)),
  );
  return { t, fields: fields as F };
}

export async function keyIdFor(engine: SyncEngine, listId: string): Promise<string> {
  const keyId = await engine.currentKeyId(listId);
  if (!keyId) throw new Error(`No key for list ${listId}`);
  return keyId;
}

/**
 * An edit's author fields: this user set the assignee, or completed it (null when reopened), but
 * only where that value really changes; the caller's own say wins.
 */
function editedBy(
  me: string,
  fields: Record<string, unknown>,
  changes: Record<string, unknown>,
): Record<string, unknown> {
  const changed = (k: string) => k in changes && (changes[k] ?? null) !== (fields[k] ?? null);
  return {
    ...changes,
    ...(changed('assignee') && !('assignedBy' in changes) ? { assignedBy: me } : {}),
    ...(changed('completedAt') && !('completedBy' in changes)
      ? { completedBy: changes.completedAt ? me : null }
      : {}),
    // Reopened or ticked off without a word on it: no longer won't do.
    ...(changed('completedAt') && !('cancelled' in changes) && fields.cancelled
      ? { cancelled: false }
      : {}),
  };
}

/** Sets fields of a list or item, each with a fresh timestamp; unchanged values are skipped. */
export const updateFields = (
  engine: SyncEngine,
  type: FieldPayload['type'],
  id: string,
  changes: Record<string, unknown>,
) => updateFieldsMany(engine, type, [{ id, changes }]);

/** `updateFields` for several records in one write, so a closed tab never keeps only part of it. */
export async function updateFieldsMany(
  engine: SyncEngine,
  type: FieldPayload['type'],
  updates: { id: string; changes: Record<string, unknown> }[],
): Promise<void> {
  const changesOf = new Map(updates.map((u) => [u.id, u.changes]));
  const refs = await Promise.all(
    [...changesOf.keys()].map(async (id) => {
      const record = await engine.storage.get(id);
      if (record?.payload?.type !== type) throw new Error(`No ${type} ${id}`);
      // Writes use the space's newest key, so a rotated key takes over on the next edit.
      const keyId = (await engine.currentKeyId(record.spaceId)) ?? record.keyId;
      return { spaceId: record.spaceId, id, keyId };
    }),
  );
  const next = engine.editClock();
  await engine.writeMany(refs, (cur, { id }) => {
    if (cur?.type !== type) throw new Error(`No ${type} ${id}`);
    return withChanges(engine, cur, changesOf.get(id)!, next);
  });
}

/** A record with `asked` set (and what an item's change also sets: `editedBy`). */
export const withChanges = <P extends FieldPayload>(
  engine: SyncEngine,
  cur: P,
  asked: Record<string, unknown>,
  next: (previous: string) => string,
): P => changedBy(engine.personalSpace, cur, asked, next);

/** `withChanges` by the user `me` (a personal space ID), without an engine (repo/shown.ts) */
export function changedBy<P extends FieldPayload>(
  me: string,
  cur: P,
  asked: Record<string, unknown>,
  next: (previous: string) => string,
): P {
  const fields = cur.fields as Record<string, unknown>;
  // Still missing, so it reads as its default already (FIELD_DEFAULTS).
  const changes = Object.fromEntries(
    Object.entries(cur.type === 'item' ? editedBy(me, fields, asked) : asked).filter(
      ([k, v]) => fields[k] !== undefined || !isDefault(FIELD_DEFAULTS[cur.type], k, v),
    ),
  );
  return setFields(cur, changes, next);
}

/**
 * `deletedAt` of an entry turned into a tombstone (TRASH_DAYS after it was deleted). Far in the
 * future, so clients from before tombstones, which drop entries deleted more than TRASH_DAYS ago,
 * keep it (docs/decisions.md).
 */
export const PRUNED = '9999-12-31T00:00:00.000Z';

/**
 * What's left of a checklist line or an attachment deleted more than TRASH_DAYS ago: its ID and
 * that it's deleted, its content cleared. Every value is stamped newer than the entry's, so a copy
 * from a device that missed the deletion (merged value by value) can't bring the line back, nor
 * its text. Values the schema requires stay, with nothing in them.
 */
const TOMBSTONES = {
  checklist: (f: Record<string, unknown>) => ({
    text: '',
    done: null,
    order: f.order,
    deletedAt: PRUNED,
  }),
  attachments: (f: Record<string, unknown>) => ({
    name: '',
    type: '',
    size: 0,
    key: '',
    addedAt: f.addedAt,
    deletedAt: PRUNED,
  }),
};

/**
 * The entry's tombstone if it's due for one (deleted more than TRASH_DAYS ago, or a tombstone
 * that a stale copy put content back into), else the entry.
 */
function prune(
  field: 'checklist' | 'attachments' | 'checkins' | 'joined',
  entry: Stamped<Record<string, unknown>>,
  cutoff: number,
  next: (previous: string) => string,
): Stamped<Record<string, unknown>> {
  const deletedAt = entry.fields.deletedAt as string | null | undefined;
  if (field === 'checkins' || field === 'joined' || !deletedAt) return entry;
  if (deletedAt !== PRUNED && !(Date.parse(deletedAt) < cutoff)) return entry;
  const fields = TOMBSTONES[field](entry.fields);
  if (canonicalJson(fields) === canonicalJson(entry.fields)) return entry;
  const newest = Object.values(entry.ts ?? {}).reduce((a, b) => (b > a ? b : a), entry.t);
  return { t: next(newest), fields };
}

/**
 * Changes entries of `checklist`, `attachments` (an item's or a comment's) or `checkins`, each
 * property with a fresh timestamp (unchanged values are skipped). A missing entry is created from `create` (null: it
 * can't be). Entries deleted more than TRASH_DAYS ago become tombstones (`prune`).
 */
export async function updateEntries(
  engine: SyncEngine,
  id: string,
  field: 'checklist' | 'attachments' | 'checkins' | 'joined',
  changes: Record<string, Record<string, unknown>>,
  create: (change: Record<string, unknown>) => Record<string, unknown> | null,
  now: number,
): Promise<void> {
  const types: FieldPayload['type'][] =
    field === 'checkins' || field === 'joined'
      ? ['habit']
      : field === 'attachments'
        ? ['item', 'comment']
        : ['item'];
  const type = types[0]!;
  const fits = (p: Payload | null | undefined): p is FieldPayload =>
    !!p && (types as string[]).includes(p.type);
  const record = await engine.storage.get(id);
  if (!record || !fits(record.payload)) throw new Error(`No ${type} ${id}`);
  const keyId = (await engine.currentKeyId(record.spaceId)) ?? record.keyId;
  const cutoff = now - TRASH_DAYS * 24 * 60 * 60 * 1000;
  const next = engine.editClock();
  await engine.write({ spaceId: record.spaceId, id, keyId }, (cur) => {
    if (!fits(cur)) throw new Error(`No ${type} ${id}`);
    const prev = (cur.fields as Record<string, unknown>)[field] as
      Record<string, Stamped<Record<string, unknown>>> | undefined;
    const entries: Record<string, Stamped<Record<string, unknown>>> = {};
    for (const [entryId, entry] of Object.entries(prev ?? {}))
      entries[entryId] = prune(field, entry, cutoff, next);
    for (const [entryId, change] of Object.entries(changes)) {
      const old = entries[entryId];
      if (old) {
        entries[entryId] = setEntry(old, change, next);
        continue;
      }
      const values = create(change);
      if (!values) throw new Error(`No ${field} entry ${entryId}`);
      // A habit's part is written even at its default: leaving is news.
      entries[entryId] =
        field === 'joined'
          ? { t: next(''), fields: values }
          : fresh(values, next(''), FIELD_DEFAULTS[field]);
    }
    return setFields(cur, { [field]: entries }, next);
  });
}

/** Items and lists stay in the trash this long before they're purged. */
export const TRASH_DAYS = 30;
