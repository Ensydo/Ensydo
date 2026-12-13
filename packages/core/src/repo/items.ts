/**
 * Tasks (items): creating, editing, checklists, moving and trashing with their subtasks, duplicating.
 * Split out of repo.ts, which re-exports all of them.
 */
import { canonicalJson } from '../canonical';
import { eveningCleared } from '../evening';
import { newId } from '../ids';
import { mergePayloads, setFields } from '../merge';
import { orderBetween } from '../order';
import {
  FIELD_DEFAULTS,
  MAX_FORMER_IDS,
  PAYLOAD_SCHEMA,
  type ChecklistEntry,
  type CommentPayload,
  type ItemFields,
  type ItemPayload,
} from '../schema';
import { splitRepeat } from '../repeat';
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { HttpError } from '../sync/transport';
import { shownParent, subtasksOf, type TreeTask } from '../task-tree';
import type { Task } from '../view';
import { fresh, keyIdFor, updateFields, updateFieldsMany, updateEntries } from './write';
import { commentsOf } from './comments';
import { currentDate, currentTime } from '../host';

export type ItemValues = Required<ItemFields>;

/**
 * A `repeat` given with its end (until, left, paused: a RepeatRule) is stored as the two fields,
 * unless `repeatEnd` is given too.
 */
export function splitEnd<T extends Partial<ItemValues>>(values: T): T {
  if (values.repeat === undefined) return values;
  const { repeat, repeatEnd } = splitRepeat(values.repeat);
  return { ...values, repeat, ...(values.repeatEnd === undefined ? { repeatEnd } : {}) };
}

/**
 * Who made a new item, who assigns it and who completed it (activity.ts): this user, unless the
 * values say (a moved copy keeps its own).
 */
export const authored = <T extends Partial<ItemValues>>(engine: SyncEngine, values: T): T =>
  authoredBy(engine.personalSpace, values);

/** `authored` by the user `me` (their personal space ID), without an engine */
function authoredBy<T extends Partial<ItemValues>>(me: string, values: T): T {
  return {
    ...values,
    ...(values.createdBy === undefined ? { createdBy: me } : {}),
    ...(values.assignee !== undefined && values.assignedBy === undefined
      ? { assignedBy: values.assignee ? me : null }
      : {}),
    ...(values.completedAt && values.completedBy === undefined ? { completedBy: me } : {}),
  };
}

export async function createItem(
  engine: SyncEngine,
  listId: string,
  values: Partial<ItemValues> & { title: string; order: string },
  /** Chosen ahead, by whoever needs to refer to it before it exists (the extension's popup) */
  id?: string,
): Promise<string> {
  id ??= await newId();
  const payload = itemPayload(engine.personalSpace, values, engine.now());
  await engine.write({ spaceId: listId, id, keyId: await keyIdFor(engine, listId) }, () => payload);
  return id;
}

/** A new item's payload as `createItem` writes it, made by the user `me`, its values stamped `t` */
export const itemPayload = (
  me: string,
  values: Partial<ItemValues> & { title: string; order: string },
  t: string,
): ItemPayload => ({
  type: 'item',
  schema: PAYLOAD_SCHEMA,
  ...fresh<ItemFields>(authoredBy(me, splitEnd(values)), t, FIELD_DEFAULTS.item),
});

/**
 * Changes a task. Put into another section, it takes along the subtasks that are with it
 * (`withSubtasksAlong`), in the same write.
 */
export const updateItem = (engine: SyncEngine, id: string, changes: Partial<ItemValues>) =>
  changes.section === undefined
    ? updateFields(engine, 'item', id, splitEnd(changes))
    : updateItems(engine, [{ id, changes }]);

/**
 * Changes several items in one write: all of them land, or none (with `withSubtasksAlong`;
 * `along: false` writes only these, e.g. an Undo putting back what a move changed).
 */
export const updateItems = async (
  engine: SyncEngine,
  updates: { id: string; changes: Partial<ItemValues> }[],
  { along = true }: { along?: boolean } = {},
) =>
  updateFieldsMany(
    engine,
    'item',
    (along ? await withSubtasksAlong(engine, updates) : updates).map((u) => ({
      ...u,
      changes: splitEnd(u.changes),
    })),
  );

/**
 * A task put into another section takes along the subtasks that are with it (3sjHeZGe, option
 * D): those in the section it leaves, theirs with them, and so on, and the completed ones (shown
 * under it wherever their section). Those in another section stay where they are, and so does
 * what's under them; so does a subtask the updates move themselves. The section is all they
 * change: a completed one stays completed (unlike `itemChanges` for the task itself).
 */
export async function withSubtasksAlong(
  engine: SyncEngine,
  updates: { id: string; changes: Partial<ItemValues> }[],
): Promise<{ id: string; changes: Partial<ItemValues> }[]> {
  if (!updates.some((u) => u.changes.section !== undefined)) return updates;
  const stored = new Map<string, StoredTask>();
  const kidsOf = new Map<string, StoredTask[]>();
  for (const u of updates) {
    if (u.changes.section === undefined || stored.has(u.id)) continue;
    const tree = await treeOf(engine, u.id);
    for (const t of tree.tasks.values()) stored.set(t.id, t);
    for (const [id, of] of tree.kids) kidsOf.set(id, of);
  }
  // A section that's gone (deleted, or never here) is no section, as on screen (`isApart`).
  const live = new Map<string, boolean>();
  for (const t of stored.values()) {
    const section = t.fields.section;
    if (!section || live.has(section)) continue;
    const p = (await engine.storage.get(section))?.payload;
    live.set(section, p?.type === 'section' && !p.fields.deletedAt);
  }
  const alongTask = (t: StoredTask): AlongTask => {
    const section = t.fields.section ?? null;
    return {
      id: t.id,
      section: section && live.get(section) ? section : null,
      completedAt: t.fields.completedAt ?? null,
    };
  };
  const tasks = new Map([...stored].map(([id, t]) => [id, alongTask(t)]));
  const kids = new Map([...kidsOf].map(([id, of]) => [id, of.map(alongTask)]));
  return subtasksAlong(
    updates,
    (id) => tasks.get(id),
    (id) => kids.get(id) ?? [],
  );
}

/** What `subtasksAlong` reads of a task: `section` null where it's one the list doesn't have */
export interface AlongTask {
  id: string;
  section: string | null;
  completedAt: string | null;
}

/**
 * `withSubtasksAlong` on tasks at hand: the web app shows what a move stores before it's stored
 * (the view's tasks and subtasks), the write works it out from storage. `kidsOf`: the subtasks a
 * task shows (task-tree.ts), not those in the trash.
 */
export function subtasksAlong<U extends { id: string; changes: Partial<ItemValues> }>(
  updates: U[],
  taskOf: (id: string) => AlongTask | undefined,
  kidsOf: (id: string) => readonly AlongTask[],
): (U | { id: string; changes: Partial<ItemValues> })[] {
  const named = new Set(updates.map((u) => u.id));
  const along: { id: string; changes: Partial<ItemValues> }[] = [];
  for (const u of updates) {
    if (u.changes.section === undefined) continue;
    const task = taskOf(u.id);
    const from = task?.section ?? null;
    const to = u.changes.section ?? null;
    if (!task || from === to) continue;
    const walk = (id: string, section: string | null) => {
      for (const k of kidsOf(id)) {
        if (named.has(k.id)) continue;
        if (k.section !== section && !k.completedAt) continue;
        named.add(k.id);
        along.push({ id: k.id, changes: { section: to } });
        walk(k.id, k.section);
      }
    };
    walk(u.id, from);
  }
  return along.length ? [...updates, ...along] : updates;
}

export type ChecklistValues = Required<ChecklistEntry['fields']>;

/** Changes lines of a task's checklist; a new line needs an `order`. */
export const updateChecklist = (
  engine: SyncEngine,
  id: string,
  changes: Record<string, Partial<ChecklistValues>>,
  now = currentTime(),
) =>
  updateEntries(
    engine,
    id,
    'checklist',
    changes,
    (c) => (c.order === undefined ? null : { text: '', done: null, deletedAt: null, ...c }),
    now,
  );

/** Moves an item to the trash. */
export const deleteItem = (engine: SyncEngine, id: string) =>
  updateItem(engine, id, { deletedAt: currentDate().toISOString() });

/**
 * Makes up the ID of a moved copy, given the old record's ID and what it goes under (its parent's
 * or item's copy, else the list): random for a move, derived where every device that makes it
 * must make the same one (repo/moved.ts).
 */
export type CopyIds = (oldId: string, underId: string) => Promise<string>;

const randomIds: CopyIds = () => newId();

/**
 * Moves an item to another list: items are encrypted with their list's key, so it's a copy plus a
 * purge. Its assignee stays only if they're in that list too: not in a list that isn't shared, nor
 * in a shared one whose `members` (user IDs, when the caller knows them) don't include them.
 */
export async function moveItem(
  engine: SyncEngine,
  id: string,
  listId: string,
  members?: readonly string[],
): Promise<string> {
  const { copy, made, purge, copied } = await copyItem(engine, id, listId, members);
  await engine.purge(purge, { copied, copies: made });
  return copy;
}

/**
 * A task's copy for a move: its values with the times they were written, only what the move
 * changes stamped now (iTyjV347). Two devices can make the same copy (a subtask following its
 * moved parent, under a derived ID: repo/moved.ts), one with an edit the other hasn't heard of;
 * stamped all at the time of the copy, the later copy's old text or title looked newer than that
 * edit and won the merge, and the edit was gone everywhere. The move's own time is formerIds'.
 */
function movedPayload(
  engine: SyncEngine,
  from: ItemPayload,
  changes: Partial<ItemValues>,
): ItemPayload {
  const defaults = FIELD_DEFAULTS.item as Record<string, unknown>;
  const set: Record<string, unknown> = authoredBy(engine.personalSpace, {
    ...(from.fields.createdBy === undefined ? {} : { createdBy: from.fields.createdBy }),
    ...changes,
  });
  // As a new record has them: values at their default left out.
  for (const [k, v] of Object.entries(set))
    if (k in defaults && canonicalJson(v) === canonicalJson(defaults[k])) set[k] = undefined;
  return setFields(from, set, engine.editClock());
}

/**
 * moveItem without the purge: the item's copy (`copy`, under `copyId`), the records it made
 * (`made`: the copy and its comments'), the ones to purge once the move is done (`purge`) and
 * those as they were copied (`copied`: what the purge keeps for changes arriving later).
 */
async function copyItem(
  engine: SyncEngine,
  id: string,
  listId: string,
  members: readonly string[] | undefined,
  copyId?: string,
  ids: CopyIds = randomIds,
): Promise<{ copy: string; made: string[]; purge: string[]; copied: LocalRecord[] }> {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item') throw new Error(`No item ${id}`);
  if (record.spaceId === listId) return { copy: id, made: [], purge: [], copied: [] };
  const values = record.payload.fields;
  const assigned = values.assignee
    ? await keepsAssignee(engine, listId, values.assignee, members)
    : true;
  // Attachments are files in the old list's space: copied over on the server first (that needs a
  // connection; without one nothing changes). Removed ones stay behind.
  const attachments = Object.fromEntries(
    Object.entries(values.attachments ?? {}).filter(([, a]) => !a.fields.deletedAt),
  );
  // Sections belong to the old list, and so does a parent task (the caller moves subtasks along).
  const copy = copyId ?? (await newId());
  const payload = movedPayload(engine, record.payload, {
    attachments,
    section: null,
    parent: null,
    ...(assigned ? {} : { assignee: null, assignedBy: null }),
    // Links to it go on working.
    formerIds: [...(values.formerIds ?? []), id].slice(-MAX_FORMER_IDS),
  });
  // Another device may have made it already (a derived ID): one record, merged.
  await engine.write({ spaceId: listId, id: copy, keyId: await keyIdFor(engine, listId) }, (cur) =>
    cur?.type === 'item' ? mergePayloads(cur, payload) : payload,
  );
  await engine.startFrom(copy, record.synced);
  // Its comments come along, as they were, with their files (under new comment IDs).
  const commentRecords = (await commentsOf(engine, [id])).filter(
    (c) => c.payload?.type === 'comment',
  );
  const comments = commentRecords.map((c) => ({
    id: c.id,
    fields: (c.payload as CommentPayload).fields,
  }));
  const moved = await Promise.all(comments.map((c) => ids(c.id, copy)));
  try {
    for (const fileId of Object.keys(attachments))
      await engine.files.copy({ space: record.spaceId, id: fileId }, { space: listId, item: copy });
    for (const [i, c] of comments.entries())
      for (const [fileId, a] of Object.entries(c.fields.attachments ?? {}))
        if (!a.fields.deletedAt)
          await engine.files.copy(
            { space: record.spaceId, id: fileId },
            { space: listId, item: moved[i]! },
          );
  } catch (err) {
    await engine.purge([copy]);
    throw err;
  }
  // As they were, with the times their values were written (like moveComment; iTyjV347): two
  // devices copying the same task make the same comment records (derived IDs), one of them with
  // an edit the other hadn't heard of.
  const commentKey = await keyIdFor(engine, listId);
  for (const [i, c] of commentRecords.entries()) {
    const p = c.payload as CommentPayload;
    const attachments = Object.fromEntries(
      Object.entries(p.fields.attachments ?? {}).filter(([, a]) => !a.fields.deletedAt),
    );
    const next = setFields(
      { ...p, fields: { ...p.fields, ...(p.fields.attachments ? { attachments } : {}) } },
      { item: copy },
      engine.editClock(),
    );
    await engine.write({ spaceId: listId, id: moved[i]!, keyId: commentKey }, (cur) =>
      cur?.type === 'comment' ? mergePayloads(cur, next) : next,
    );
  }
  return {
    copy,
    made: [copy, ...moved],
    purge: [id, ...comments.map((c) => c.id)],
    copied: [record, ...commentRecords],
  };
}

/** Whether a task assigned to `userId` stays assigned in list `listId` (moveItem). */
async function keepsAssignee(
  engine: SyncEngine,
  listId: string,
  userId: string,
  members: readonly string[] | undefined,
): Promise<boolean> {
  // A list the server doesn't know yet (made here, not synced) isn't shared either.
  const space = (await engine.spaces()).find((s) => s.id === listId);
  if ((space?.members ?? 1) < 2) return false;
  return !members?.length || members.includes(userId);
}

/** A list's tasks from storage, with their fields */
type StoredTask = TreeTask & { fields: ItemFields };

/** A task record's tree fields */
const storedTask = (r: LocalRecord): StoredTask | undefined => {
  if (r.payload?.type !== 'item') return undefined;
  const f = r.payload.fields;
  return {
    id: r.id,
    listId: r.spaceId,
    parent: f.parent ?? null,
    deletedAt: f.deletedAt ?? null,
    fields: f,
  };
};

/**
 * A task's part of its list as the tree the view shows (task-tree.ts): the task, the tasks above
 * it and everything below it, their subtasks by parent (not those in the trash). A loop of parents is cut where the view cuts it,
 * so walks down the tree end and take along what the user sees under a task.
 *
 * Read by index, a level at a time (StorageAdapter.childrenOf), not the whole list: Agents'
 * 12k records were half a second per read, and a move read them 3 + k times (gtxA0Pmu). Where
 * a task shows depends only on the tasks above it (shownParent), and those are all here.
 */
async function treeOf(
  engine: SyncEngine,
  id: string,
): Promise<{ tasks: Map<string, StoredTask>; kids: Map<string, StoredTask[]>; task?: StoredTask }> {
  const tasks = new Map<string, StoredTask>();
  const record = await engine.storage.get(id);
  const task = record && storedTask(record);
  if (!task) return { tasks, kids: new Map() };
  tasks.set(id, task);
  // Up: its parents, as far as they go (or loop back).
  for (let up = task.parent; up && !tasks.has(up);) {
    const r = await engine.storage.get(up);
    const t = r && storedTask(r);
    if (!t) break;
    tasks.set(t.id, t);
    up = t.parent;
  }
  // Down: what names a task found so far as its parent, until nothing new turns up (a parent
  // above may be below too, in a loop).
  const walked = new Set([id]);
  for (let level = [id]; level.length;) {
    const next: string[] = [];
    for (const r of await engine.storage.childrenOf(level)) {
      const t = storedTask(r);
      if (!t || walked.has(t.id)) continue;
      walked.add(t.id);
      tasks.set(t.id, t);
      next.push(t.id);
    }
    level = next;
  }
  return { tasks, kids: subtasksOf(tasks), task };
}

/** A task's subtasks, theirs, and so on, depth first (not those in the trash). */
const below = (kids: Map<string, StoredTask[]>, id: string): string[] =>
  (kids.get(id) ?? []).flatMap((k) => [k.id, ...below(kids, k.id)]);

/** A task's subtasks, theirs, and so on (not those in the trash). */
export async function descendantIds(engine: SyncEngine, id: string): Promise<string[]> {
  return below((await treeOf(engine, id)).kids, id);
}

/**
 * Moves a task to the trash with its subtasks, in one write. Returns their IDs, the task's
 * first (setting `deletedAt` back to null on them restores them).
 */
export async function trashTree(engine: SyncEngine, id: string): Promise<string[]> {
  const ids = [id, ...(await descendantIds(engine, id))];
  const deletedAt = currentDate().toISOString();
  await updateItems(
    engine,
    ids.map((i) => ({ id: i, changes: { deletedAt } })),
  );
  return ids;
}

/**
 * Moves a task with its subtasks to another list (under `parent` there, or at the top). Moving
 * makes copies with new IDs (`moveItem`), so the subtasks are pointed at their parent's copy.
 * `moved` is called with each task's ID before and after. Returns the task's new ID.
 *
 * The old records are purged once all of them are copied, so no subtask is ever left without its
 * parent meanwhile (which repo/moved.ts would take for one a move left behind); if a copy fails,
 * the copies made so far are purged instead and the tree stays where it was.
 */
export async function moveTree(
  engine: SyncEngine,
  id: string,
  listId: string,
  parent: string | null = null,
  moved?: (from: string, to: string) => Promise<void> | void,
  /** The people of the list it goes to, when known (moveItem) */
  members?: readonly string[],
  /** Random by default (CopyIds) */
  ids: CopyIds = randomIds,
): Promise<string> {
  const { kids } = await treeOf(engine, id);
  const made: string[] = [];
  const purge: string[] = [];
  const originals: LocalRecord[] = [];
  const move = async (from: string, under: string | null): Promise<string> => {
    const copied = await copyItem(
      engine,
      from,
      listId,
      members,
      await ids(from, under ?? listId),
      ids,
    );
    made.push(...copied.made);
    purge.push(...copied.purge);
    originals.push(...copied.copied);
    if (under) await updateItem(engine, copied.copy, { parent: under });
    await moved?.(from, copied.copy);
    for (const k of kids.get(from) ?? []) await move(k.id, copied.copy);
    return copied.copy;
  };
  let copy: string;
  try {
    copy = await move(id, parent);
  } catch (err) {
    if (made.length) await engine.purge(made);
    throw err;
  }
  await engine.purge(purge, { copied: originals, copies: made });
  return copy;
}

/**
 * What a change to a task also changes: put into a section, a completed task is open again (it
 * shows there, not under Completed); moved to another day, it's no longer "This Evening".
 */
export function itemChanges(
  task: Pick<Task, 'completedAt' | 'evening' | 'start'>,
  changes: Partial<ItemValues>,
): Partial<ItemValues> {
  if (changes.section !== undefined && task.completedAt && !('completedAt' in changes))
    changes = { ...changes, completedAt: null };
  return { ...changes, ...eveningCleared(task, changes) };
}

/** Changes a task, with what that also changes (`itemChanges`). */
export async function changeItem(engine: SyncEngine, id: string, changes: Partial<ItemValues>) {
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item') throw new Error(`No item ${id}`);
  const f = record.payload.fields;
  const task = {
    completedAt: f.completedAt ?? null,
    evening: f.evening ?? false,
    start: f.start ?? null,
  };
  return updateItem(engine, id, itemChanges(task, changes));
}

/**
 * What a copy of a task takes along: what it says and when, not its life so far (completion,
 * files, comments, who made or assigned it, former IDs, a snooze, a pin). Removed checklist lines
 * stay behind.
 */
export function copiedFields(f: ItemFields): ItemFields {
  const {
    completedAt: _completedAt,
    completedBy: _completedBy,
    cancelled: _cancelled,
    createdBy: _createdBy,
    assignedBy: _assignedBy,
    deletedAt: _deletedAt,
    attachments: _attachments,
    formerIds: _formerIds,
    snoozedUntil: _snoozedUntil,
    pinnedAt: _pinnedAt,
    occurrence: _occurrence,
    // The start date's old name (schema.ts): written again along with `start`.
    due: _due,
    ...rest
  } = f as ItemFields & { due?: unknown };
  const checklist = Object.fromEntries(
    Object.entries(f.checklist ?? {}).filter(([, e]) => !e.fields.deletedAt),
  );
  return { ...rest, ...(f.checklist ? { checklist } : {}) };
}

/**
 * Copies file `fileId` of list `space` under a new ID for item `item` there, and returns that
 * ID. A server from before new IDs looks for the source under the new one (404): then it's
 * copied under the same ID, which keeps sharing the one file (as such servers always did).
 */
async function copyFileAnew(engine: SyncEngine, space: string, fileId: string, item: string) {
  const id = await newId();
  try {
    await engine.files.copy({ space, id: fileId }, { space, item, id });
    return id;
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 404)) throw err;
    await engine.files.copy({ space, id: fileId }, { space, item });
    return fileId;
  }
}

/**
 * Duplicates a task with its subtasks, right below it (in its section, under its parent). The
 * copies are open, without comments; files come along when they can be copied on the server
 * (that needs a connection). Returns the copy's ID and whether files were left behind.
 *
 * A top-level task's next one is among all its list's tasks: `next`, the order of the next task
 * shown at the top after it (null: none) as the caller sees it, saves reading them (gtxA0Pmu).
 */
export async function duplicateItem(
  engine: SyncEngine,
  id: string,
  { next: nextTop }: { next?: string | null } = {},
): Promise<{ id: string; filesLeft: boolean }> {
  const { tasks, kids, task } = await treeOf(engine, id);
  const record = await engine.storage.get(id);
  if (record?.payload?.type !== 'item' || !task) throw new Error(`No item ${id}`);
  const f = record.payload.fields;
  // Where it shows: the copy goes there, before the next task after it.
  const parent = shownParent(task, tasks);
  const shownWith = async (): Promise<Map<string, StoredTask>> => {
    if (!parent) {
      const all = new Map<string, StoredTask>();
      for (const r of await engine.storage.bySpace(record.spaceId)) {
        const t = storedTask(r);
        if (t) all.set(t.id, t);
      }
      return all;
    }
    // Its parent's subtasks: what's above them is here already.
    const around = new Map(tasks);
    for (const r of await engine.storage.childrenOf([parent])) {
      const t = storedTask(r);
      if (t) around.set(t.id, t);
    }
    return around;
  };
  let next: string | null;
  if (!parent && nextTop !== undefined && (nextTop === null || nextTop > f.order)) next = nextTop;
  else {
    const around = await shownWith();
    const siblings = [...around.values()].flatMap((t) =>
      !t.deletedAt && shownParent(t, around) === parent && t.fields.order > f.order
        ? [t.fields.order]
        : [],
    );
    next = siblings.sort()[0] ?? null;
  }
  let filesLeft = false;
  const copyOne = async (values: ItemFields, extra: Partial<ItemValues>) => {
    const live = Object.entries(values.attachments ?? {}).filter(([, a]) => !a.fields.deletedAt);
    const copy = await newId();
    // Each file copied under a new ID, for the copy: removing it from one of the two (or
    // purging the original) must leave the other's. The key stays the same.
    // A copy that fails (quota, connection) leaves the rest behind; the ones copied so far stay
    // in the copy, or their rows would point at a live task that lists none of them: never
    // cleaned up, not deletable from the app, counted against the quota.
    const attachments: NonNullable<ItemFields['attachments']> = {};
    try {
      for (const [fileId, a] of live)
        attachments[await copyFileAnew(engine, record.spaceId, fileId, copy)] = a;
    } catch {
      filesLeft = true;
    }
    return createItem(
      engine,
      record.spaceId,
      {
        ...copiedFields(values),
        ...extra,
        ...(Object.keys(attachments).length ? { attachments } : {}),
      },
      copy,
    );
  };
  const copy = await copyOne(f, { order: orderBetween(f.order, next), parent });
  const copyKids = async (from: string, to: string) => {
    for (const kid of kids.get(from) ?? []) {
      const r = await engine.storage.get(kid.id);
      if (r?.payload?.type !== 'item') continue;
      const k = await copyOne(r.payload.fields, { parent: to });
      await copyKids(kid.id, k);
    }
  };
  await copyKids(id, copy);
  return { id: copy, filesLeft };
}
