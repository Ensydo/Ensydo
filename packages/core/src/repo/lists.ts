/**
 * Lists and their sections.
 * Split out of repo.ts, which re-exports all of them.
 */
import { toBase64 } from '../encoding';
import { newId } from '../ids';
import { generateKey, keyRecordId, listIdKeyFor } from '../keys';
import { setListOwner } from '../members';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type ListFields,
  type ListPayload,
  type SectionFields,
  type SectionPayload,
} from '../schema';
import { spaceKeyId, type SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { fresh, keyIdFor, updateFields } from './write';
import { currentDate } from '../host';

/**
 * Creates a list: a new space with its own key (a record in the personal space); the list record's
 * ID is the space ID. It comes with its ID key (ListFields.idKey), for member and habit log IDs.
 */
export async function createList(
  engine: SyncEngine,
  values: { name: string; order: string; inbox?: boolean; forRoutine?: boolean },
  /** Its ID, when it's worked out (foldedAreaId); else a new one */
  id?: string,
): Promise<string> {
  const spaceId = id ?? (await newId());
  const key = await toBase64(await generateKey());
  const t = engine.now();
  await engine.write(
    { spaceId: engine.personalSpace, id: await keyRecordId(engine, spaceId, 1), keyId: 'master' },
    () => ({ type: 'key', schema: PAYLOAD_SCHEMA, spaceId, version: 1, key, t }),
  );
  const idKey = await toBase64(await listIdKeyFor(await engine.idKey(), spaceId));
  const payload = listPayload({ ...values, idKey }, t);
  await engine.write({ spaceId, id: spaceId, keyId: spaceKeyId(spaceId, 1) }, () => payload);
  // Its owner is this user, by this device's word (members.ts).
  await setListOwner(engine, spaceId, engine.personalSpace);
  return spaceId;
}

/** A new list's payload as `createList` writes it (with its `idKey`), its values stamped `t` */
export const listPayload = (
  values: Partial<ListFields> & { name: string },
  t: string,
): ListPayload => ({
  type: 'list',
  schema: PAYLOAD_SCHEMA,
  // `forRoutine` always, `false` too: a list without it is one markRoutineLists guesses about
  ...fresh<ListFields>(
    { ...values, forRoutine: values.forRoutine ?? false },
    t,
    FIELD_DEFAULTS.list,
  ),
});

export type ListValues = Required<ListFields>;
export type SectionValues = Required<SectionFields>;

/** Adds a section (a heading that groups tasks) to a list. */
export async function createSection(
  engine: SyncEngine,
  listId: string,
  values: { name: string; order: string },
  /** Its ID, chosen ahead (an edit shown before it's stored) */
  id?: string,
): Promise<string> {
  id ??= await newId();
  const payload = sectionPayload(values, engine.now());
  await engine.write({ spaceId: listId, id, keyId: await keyIdFor(engine, listId) }, () => payload);
  return id;
}

/** A new section's payload as `createSection` writes it, its values stamped `t` */
export const sectionPayload = (
  values: { name: string; order: string },
  t: string,
): SectionPayload => ({
  type: 'section',
  schema: PAYLOAD_SCHEMA,
  ...fresh<SectionFields>(values, t, FIELD_DEFAULTS.section),
});

export const updateSection = (engine: SyncEngine, id: string, changes: Partial<SectionValues>) =>
  updateFields(engine, 'section', id, changes);

/** Deletes a section; its tasks keep pointing at it (restoring brings them back), it is purged after TRASH_DAYS. */
export const deleteSection = (engine: SyncEngine, id: string) =>
  updateSection(engine, id, { deletedAt: currentDate().toISOString() });

export const updateList = (
  engine: SyncEngine,
  id: string,
  changes: Partial<Omit<ListValues, 'inbox'>>,
) => updateFields(engine, 'list', id, changes);

/** Moves a list with its items to the trash. */
export const deleteList = (engine: SyncEngine, id: string) =>
  updateList(engine, id, { deletedAt: currentDate().toISOString() });

/**
 * Marks the lists Share made for a routine before the mark existed (`forRoutine`, 2026-12-04):
 * `true` on those, `false` on the user's other shared lists, so each is guessed once. Every list
 * made since carries the field (`listPayload` always writes it), so only a list record that never
 * had it is guessed: one from before, or one an older app version made (its Share still makes
 * routine lists without the mark), never a list of the user's own that only looks like one. A
 * routine's list, by the guess: the user's own, shared (Share always invited someone), named
 * after the one routine in it, holding nothing else (no tasks, not even in the trash, no notes,
 * sections or lists inside it). Only the owner writes; the other members see the mark once it
 * syncs. Runs after every sync (a list that arrives later, from a restored backup or a device
 * that was offline, is marked too), so it reads only the lists' own records, and a list's other
 * records only for a list still unguessed (none, once done): it ran on the main thread over every
 * record on every sync before. True when it marked one as a routine's.
 */
export async function markRoutineLists(engine: SyncEngine): Promise<boolean> {
  const lists = await engine.storage.listRecords();
  /** Lists other lists sit in */
  const parents = new Set<string>();
  const unguessed: LocalRecord[] = [];
  for (const r of lists) {
    const p = r.payload;
    if (p?.type !== 'list') continue;
    if (p.fields.parent && !p.fields.deletedAt) parents.add(p.fields.parent);
    if (!('forRoutine' in p.fields) && !p.fields.inbox && !p.fields.deletedAt) unguessed.push(r);
  }
  if (!unguessed.length) return false;
  const owned = new Set(
    (await engine.spaces())
      .filter((s) => s.kind === 'list' && s.role === 'owner' && s.members > 1)
      .map((s) => s.id),
  );
  let marked = false;
  for (const r of unguessed) {
    if (!owned.has(r.id) || r.payload?.type !== 'list') continue;
    const f = r.payload.fields;
    const routine =
      !parents.has(r.id) &&
      (f.kind ?? 'list') === 'list' &&
      !(f.description ?? '').trim() &&
      (await onlyRoutineIn(engine, r.id)) === f.name;
    await updateList(engine, r.id, { forRoutine: routine });
    marked ||= routine;
  }
  return marked;
}

/** The name of the one routine in a list holding nothing else (no tasks, not even deleted ones, no sections) */
async function onlyRoutineIn(engine: SyncEngine, listId: string): Promise<string | null> {
  const names: string[] = [];
  for (const r of await engine.storage.bySpace(listId)) {
    const p = r.payload;
    if (!p) continue;
    if (p.type === 'item') return null;
    if (p.type === 'section' && !p.fields.deletedAt) return null;
    if (p.type === 'habit' && !p.fields.deletedAt) names.push(p.fields.name);
  }
  return names.length === 1 ? names[0]! : null;
}
