/**
 * Templates and copies of a list: its content, a new list from it, duplicating.
 * Split out of repo.ts, which re-exports all of them.
 */
import { addDays, localDate } from '../dates';
import { newId } from '../ids';
import {
  FIELD_DEFAULTS,
  PAYLOAD_SCHEMA,
  type TemplateContent,
  type TemplateFields,
  type TemplatePayload,
  type ItemFields,
} from '../schema';
import type { SyncEngine } from '../sync/engine';
import { shownParent, type TreeTask } from '../task-tree';
import { fresh, updateFields } from './write';
import { copiedFields, createItem } from './items';
import { createList, updateList, createSection } from './lists';

export type TemplateValues = Required<TemplateFields>;

/** Adds a list template, in the personal space. Returns its ID. */
export async function createTemplate(
  engine: SyncEngine,
  values: Pick<TemplateValues, 'name' | 'order' | 'content'> & Partial<TemplateValues>,
): Promise<string> {
  const id = await newId();
  const t = engine.now();
  const all: TemplateValues = { icon: null, deletedAt: null, ...values };
  const payload: TemplatePayload = {
    type: 'template',
    schema: PAYLOAD_SCHEMA,
    ...fresh<TemplateFields>(all, t, FIELD_DEFAULTS.template),
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => payload);
  return id;
}

/** Changes a template (renames it, or removes it with `deletedAt`). */
export const updateTemplate = (engine: SyncEngine, id: string, changes: Partial<TemplateValues>) =>
  updateFields(engine, 'template', id, changes);

/** Days from one date to another (YYYY-MM-DD), negative when `to` is earlier */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A task's dates moved by some days (start, deadline, the repeat's end). */
function shifted(f: ItemFields, days: number): ItemFields {
  // Without the start date's old name (schema.ts), written again along with `start`.
  const { due: _due, ...rest } = f as ItemFields & { due?: unknown };
  if (!days) return rest;
  const move = <D extends { date: string }>(d: D | null | undefined) =>
    d ? { ...d, date: addDays(d.date, days) } : d;
  return {
    ...rest,
    ...(f.start ? { start: move(f.start) } : {}),
    ...(f.deadline ? { deadline: move(f.deadline) } : {}),
    ...(f.repeatEnd?.until
      ? { repeatEnd: { ...f.repeatEnd, until: addDays(f.repeatEnd.until, days) } }
      : {}),
  };
}

/**
 * A list as a template: its look, sections and open tasks and notes (completed and trashed ones
 * stay behind; a subtask of one that stays behind goes to the top). Dates are kept as they are,
 * with today as the day they're relative to.
 */
export async function listContent(
  engine: SyncEngine,
  listId: string,
  today = localDate(),
): Promise<TemplateContent> {
  const records = await engine.storage.bySpace(listId);
  const list = records.find((r) => r.id === listId)?.payload;
  if (list?.type !== 'list') throw new Error(`No list ${listId}`);
  const sections = records.flatMap((r) =>
    r.payload?.type === 'section' && !r.payload.fields.deletedAt
      ? [{ id: r.id, name: r.payload.fields.name, order: r.payload.fields.order }]
      : [],
  );
  const known = new Set(sections.map((s) => s.id));
  const open = records.flatMap((r) =>
    r.payload?.type === 'item' && !r.payload.fields.deletedAt && !r.payload.fields.completedAt
      ? [{ id: r.id, fields: r.payload.fields }]
      : [],
  );
  const kept = new Set(open.map((t) => t.id));
  // Parents as the list shows them (task-tree.ts): a loop of parents is cut where it shows cut.
  const tree = new Map<string, TreeTask>();
  for (const r of records)
    if (r.payload?.type === 'item') {
      const { parent = null, deletedAt = null } = r.payload.fields;
      tree.set(r.id, { id: r.id, listId, parent, deletedAt });
    }
  const tasks = open.map(({ id, fields }) => {
    const f = copiedFields(fields);
    const parent = shownParent(tree.get(id)!, tree);
    return {
      id,
      fields: {
        ...f,
        parent: parent && kept.has(parent) ? parent : null,
        section: f.section && known.has(f.section) ? f.section : null,
        // Assignees are people of this list; a new one may have others.
        assignee: null,
      },
    };
  });
  const l = list.fields;
  return {
    base: today,
    ...(l.color ? { color: l.color } : {}),
    ...(l.tint ? { tint: l.tint } : {}),
    ...(l.layout ? { layout: l.layout } : {}),
    ...(l.view ? { view: l.view } : {}),
    ...(l.description ? { description: l.description } : {}),
    sections,
    tasks,
  };
}

/**
 * Makes a new list from a template's content (or a list's, to duplicate it): its sections, then
 * its tasks, parents before their subtasks, with the dates moved by as many days as lie between
 * the content's `base` and `today`. Returns the new list's ID.
 */
export async function createListFrom(
  engine: SyncEngine,
  values: { name: string; order: string; icon?: string | null },
  content: TemplateContent,
  today = localDate(),
): Promise<string> {
  const listId = await createList(engine, { name: values.name, order: values.order });
  const look = {
    icon: values.icon ?? null,
    color: content.color ?? null,
    tint: content.tint ?? null,
    layout: content.layout ?? 'list',
    view: content.view ?? null,
    description: content.description ?? '',
  };
  await updateList(engine, listId, look);
  const sectionIds = new Map<string, string>();
  for (const s of content.sections)
    sectionIds.set(s.id, await createSection(engine, listId, { name: s.name, order: s.order }));
  const days = daysBetween(content.base, today);
  const taskIds = new Map<string, string>();
  const ids = new Set(content.tasks.map((t) => t.id));
  // Parents first: a task waits until its parent (if it's in the content) has been made.
  let pending = content.tasks;
  while (pending.length) {
    const later: typeof pending = [];
    for (const t of pending) {
      const parent = t.fields.parent && ids.has(t.fields.parent) ? t.fields.parent : null;
      if (parent && !taskIds.has(parent)) {
        later.push(t);
        continue;
      }
      const f = shifted(t.fields, days);
      taskIds.set(
        t.id,
        await createItem(engine, listId, {
          ...f,
          section: (f.section && sectionIds.get(f.section)) || null,
          parent: parent ? taskIds.get(parent)! : null,
        }),
      );
    }
    // A loop of parents: the rest go to the top.
    if (later.length === pending.length)
      pending = later.map((t) => ({ ...t, fields: { ...t.fields, parent: null } }));
    else pending = later;
  }
  return listId;
}

/** What a list's copy got (open tasks) and what stayed in the original, as counts. */
export interface DuplicateSummary {
  copied: number;
  done: number;
  comments: number;
  files: number;
  assigned: number;
}

/**
 * Duplicates a list: a new one with its look, sections and open tasks, right after it. Returns
 * the copy's ID and what was copied and left behind (done tasks, comments, files, assignees).
 */
export async function duplicateList(
  engine: SyncEngine,
  listId: string,
  values: { name: string; order: string },
): Promise<{ id: string; summary: DuplicateSummary }> {
  const record = await engine.storage.get(listId);
  if (record?.payload?.type !== 'list') throw new Error(`No list ${listId}`);
  const content = await listContent(engine, listId);
  const records = await engine.storage.bySpace(listId);
  const items = records.flatMap((r) =>
    r.payload?.type === 'item' && !r.payload.fields.deletedAt ? [r.payload.fields] : [],
  );
  const live = new Set(
    records.flatMap((r) =>
      r.payload?.type === 'item' && !r.payload.fields.deletedAt ? [r.id] : [],
    ),
  );
  const summary: DuplicateSummary = {
    copied: content.tasks.length,
    done: items.filter((f) => f.completedAt).length,
    comments: records.filter(
      (r) =>
        r.payload?.type === 'comment' &&
        !r.payload.fields.deletedAt &&
        live.has(r.payload.fields.item),
    ).length,
    files: items.reduce(
      (n, f) => n + Object.values(f.attachments ?? {}).filter((a) => !a.fields.deletedAt).length,
      0,
    ),
    assigned: items.filter((f) => f.assignee).length,
  };
  const id = await createListFrom(
    engine,
    { ...values, icon: record.payload.fields.icon ?? null },
    content,
  );
  return { id, summary };
}
