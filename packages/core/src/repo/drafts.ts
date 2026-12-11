/**
 * Drafts (W1W0v2AG: a tab of their own in History): what this device
 * changed in a task that has nowhere to go any more. The engine keeps a record it had changed
 * when the server purged it (SyncEngine.rescued); repo/moved.ts brings over those of a task moved
 * to a list this user can write. What's left (the task was deleted for good meanwhile, or moved
 * to a list this user can't edit) shows as a draft, until the user restores it (a task again) or
 * lets it go. Nothing lets one go by itself (the user, f05-3: "nothing should ever be fully thrown
 * away").
 */
import { parseHlc } from '../hlc';
import { MERGE_STRATEGIES } from '../merge';
import {
  MAX_FORMER_IDS,
  type CommentPayload,
  type ItemFields,
  type ItemPayload,
  type Stamped,
} from '../schema';
import type { Rescued, SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
import { HttpError } from '../sync/transport';
import { createComment } from './comments';
import { createItem } from './items';
import { moveComment } from './moved';
import { updateFields } from './write';

/** One thing changed here, as a draft's row tells it */
export type DraftChange =
  | { what: 'title'; title: string }
  /** The description: the lines added here (in order) and how many went */
  | { what: 'body'; added: string[]; removed: number }
  | { what: 'checklist'; count: number }
  | { what: 'files'; count: number }
  | { what: 'completed' }
  | { what: 'reopened' }
  | { what: 'dates' }
  | { what: 'tags' }
  | { what: 'priority' }
  | { what: 'other' }
  /** Kept records it takes along */
  | { what: 'comments'; count: number }
  | { what: 'subtasks'; count: number }
  /** A comment kept on its own: what it says */
  | { what: 'comment'; body: string };

export interface Draft {
  /** The kept task's ID, or a comment's when only that was kept */
  id: string;
  type: 'item' | 'comment';
  /** The list it was in */
  spaceId: string;
  /** The task's title (a comment's: the title of its task, '' when that's not known) */
  title: string;
  /** When this device kept it (ms) */
  at: number;
  /** When it was last changed here (ms; null when that isn't known) */
  changedAt: number | null;
  changes: DraftChange[];
  /** The kept records that go with it: its comments and subtasks, theirs, and so on */
  with: string[];
  /**
   * Comments on it that are still here: written here after it was gone elsewhere, they were
   * synced, but nothing shows them without their task
   */
  left: string[];
  /** A comment's task, by ID */
  item?: string;
}

/** What happened to a draft's task, from the list's history: moved away, or deleted for good */
export interface DraftFate {
  how: 'moved' | 'deleted';
  /** Who did it, when the history tells (moving logs it; a delete for good only the delete before) */
  by: string | null;
  /** moved: the list it went to */
  to?: string;
}

const ms = (hlc: string) => {
  try {
    return parseHlc(hlc).wall;
  } catch {
    return 0;
  }
};

/** The newest time of an entry (a checklist line, an attachment) */
const newest = (e: Stamped) => Object.values(e.ts ?? {}).reduce((a, b) => (b > a ? b : a), e.t);

const DATES = new Set([
  'start',
  'deadline',
  'repeat',
  'repeatEnd',
  'reminders',
  'deadlineReminders',
  'someday',
  'evening',
  'duration',
  'snoozedUntil',
]);

/** A kept record's own changes since its last synced version, and when the newest was made */
function changesOf(kept: Rescued): { changes: DraftChange[]; at: string } {
  const p = kept.payload as ItemPayload | CommentPayload;
  const was =
    kept.synced?.type === p.type ? (kept.synced as ItemPayload | CommentPayload) : undefined;
  const since = was?.t ?? '';
  const f = p.fields as Record<string, unknown>;
  const before = (was?.fields ?? {}) as Record<string, unknown>;
  const strategies: Record<string, string> = MERGE_STRATEGIES[p.type];
  const s = p as Stamped;
  let at = '';
  const changed: string[] = [];
  const entries: Record<string, number> = {};
  if (!kept.context)
    for (const [name, value] of Object.entries(f)) {
      if (value === undefined) continue;
      if (strategies[name] === 'entries') {
        let n = 0;
        for (const e of Object.values(value as Record<string, Stamped>)) {
          const t = newest(e);
          if (t <= since) continue;
          n++;
          if (t > at) at = t;
        }
        if (n) entries[name] = n;
        continue;
      }
      const t = name in s.fields ? (s.ts?.[name] ?? s.t) : '';
      if (t <= since) continue;
      if (t > at) at = t;
      changed.push(name);
    }
  const out: DraftChange[] = [];
  if (p.type === 'comment') {
    out.push({ what: 'comment', body: p.fields.body });
    if (entries.attachments) out.push({ what: 'files', count: entries.attachments });
    return { changes: out, at };
  }
  const has = (name: string) => changed.includes(name);
  if (has('title')) out.push({ what: 'title', title: p.fields.title });
  if (has('body')) {
    const old = String(before.body ?? '').split('\n');
    const now = String(p.fields.body ?? '').split('\n');
    const pool = [...old];
    const added = now.filter((line) => {
      const i = pool.indexOf(line);
      if (i < 0) return line.trim() !== '';
      pool.splice(i, 1);
      return false;
    });
    out.push({ what: 'body', added, removed: pool.filter((l) => l.trim()).length });
  }
  if (entries.checklist) out.push({ what: 'checklist', count: entries.checklist });
  if (entries.attachments) out.push({ what: 'files', count: entries.attachments });
  if (has('completedAt'))
    out.push({ what: p.fields.completedAt ? 'completed' : 'reopened' } as DraftChange);
  if (changed.some((n) => DATES.has(n))) out.push({ what: 'dates' });
  if (has('tags')) out.push({ what: 'tags' });
  if (has('priority')) out.push({ what: 'priority' });
  // (Who completed it goes with completing it.)
  const told = new Set(['title', 'body', 'completedAt', 'completedBy', 'cancelled', 'tags']);
  for (const n of ['priority', ...DATES]) told.add(n);
  if (changed.some((n) => !told.has(n))) out.push({ what: 'other' });
  return { changes: out, at };
}

/**
 * The drafts in what the engine kept, newest first: one per kept task with its kept comments and
 * subtasks (which were changed or added here too) and the comments left on it in `records` (the
 * local ones), and one per comment kept without its task. (Kept habits aren't drafts: a habit is
 * its check-ins, which aren't kept.)
 */
export function drafts(rescued: Rescued[], records: Iterable<LocalRecord> = []): Draft[] {
  // Changes from elsewhere on their way to a moved copy are no task of their own.
  const kept = rescued.filter((k) => !k.partial);
  if (!kept.length) return [];
  const byId = new Map(kept.map((k) => [k.id, k]));
  const left = new Map<string, string[]>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'comment' || p.fields.deletedAt) continue;
    const on = byId.get(p.fields.item);
    if (on?.payload.type === 'item' && on.spaceId === r.spaceId)
      left.set(on.id, [...(left.get(on.id) ?? []), r.id]);
  }
  const parentOf = (k: Rescued) => {
    const p = k.payload;
    const id = p.type === 'item' ? p.fields.parent : p.type === 'comment' ? p.fields.item : null;
    return id && byId.get(id)?.payload.type === 'item' ? id : null;
  };
  const under = new Map<string, Rescued[]>();
  for (const k of kept) {
    const parent = parentOf(k);
    if (parent) under.set(parent, [...(under.get(parent) ?? []), k]);
  }
  const out: Draft[] = [];
  /** Each draft's newest change here (HLC, so ordered even within a millisecond) */
  const newestHere = new Map<string, string>();
  for (const k of kept) {
    const p = k.payload;
    if ((p.type !== 'item' && p.type !== 'comment') || parentOf(k)) continue;
    // Everything below it (a loop of parents is cut where it closes).
    const all: Rescued[] = [];
    const seen = new Set([k.id]);
    for (let i = -1; i < all.length; i++)
      for (const c of under.get(i < 0 ? k.id : all[i]!.id) ?? [])
        if (!seen.has(c.id)) {
          seen.add(c.id);
          all.push(c);
        }
    const leftOn = [k, ...all].flatMap((c) => left.get(c.id) ?? []);
    // Only a comment's task, and the comment let go: nothing of it was changed here.
    if (k.context && !all.length && !leftOn.length) continue;
    const own = changesOf(k);
    let at = own.at;
    let comments = leftOn.length;
    let subtasks = 0;
    for (const c of all) {
      const t = changesOf(c).at;
      if (t > at) at = t;
      if (c.payload.type === 'comment') comments++;
      else subtasks++;
    }
    newestHere.set(k.id, at);
    const changes = [...own.changes];
    if (subtasks) changes.push({ what: 'subtasks', count: subtasks });
    if (comments) changes.push({ what: 'comments', count: comments });
    out.push({
      id: k.id,
      type: p.type,
      spaceId: k.spaceId,
      title: p.type === 'item' ? p.fields.title : '',
      at: k.at,
      changedAt: at ? ms(at) || null : null,
      changes,
      with: all.map((c) => c.id),
      left: leftOn,
      ...(p.type === 'comment' ? { item: p.fields.item } : {}),
    });
  }
  // Kept in the same sync: the one changed last first.
  const changed = (d: Draft) => newestHere.get(d.id) ?? '';
  return out.sort(
    (a, b) =>
      b.at - a.at ||
      (changed(a) === changed(b) ? (a.id < b.id ? -1 : 1) : changed(a) > changed(b) ? -1 : 1),
  );
}

/** What happened to a draft's task, from the history in its list's records (`records`) */
export function draftFate(records: Iterable<LocalRecord>, draft: Draft): DraftFate {
  const id = draft.type === 'item' ? draft.id : draft.item;
  let moved: { at: number; by: string; to?: string } | undefined;
  let deleted: { at: number; by: string } | undefined;
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'log' || r.spaceId !== draft.spaceId) continue;
    for (const e of p.entries) {
      if (e.item !== id || e.on) continue;
      if (e.k === 'movedOut' && (!moved || e.at > moved.at))
        moved = { at: e.at, by: p.by, ...(typeof e.to === 'string' ? { to: e.to } : {}) };
      if (e.k === 'deleted' && (!deleted || e.at > deleted.at)) deleted = { at: e.at, by: p.by };
    }
  }
  if (moved) return { how: 'moved', by: moved.by, ...(moved.to ? { to: moved.to } : {}) };
  return { how: 'deleted', by: deleted?.by ?? null };
}

/**
 * Copies files over to the new record (`item` in space `to`); leaves out those the server no
 * longer has (purged with their task), throws on other failures (no connection: try again later).
 */
async function copyFiles(
  engine: SyncEngine,
  from: string,
  to: string,
  item: string,
  attachments: Record<string, Stamped<{ deletedAt?: string | null }>> | undefined,
) {
  const out: typeof attachments = {};
  for (const [id, a] of Object.entries(attachments ?? {})) {
    if (a.fields.deletedAt) continue;
    try {
      await engine.files.copy({ space: from, id }, { space: to, item });
      out[id] = a;
    } catch (err) {
      if (!(err instanceof HttpError && err.status === 404)) throw err;
    }
  }
  return out as NonNullable<ItemFields['attachments']>;
}

/** A list, section or task that's here and not in the trash */
const live = (r: LocalRecord | undefined, type: string, spaceId: string) =>
  !!r?.payload &&
  r.payload.type === type &&
  r.spaceId === spaceId &&
  'fields' in r.payload &&
  !(r.payload.fields as { deletedAt?: string | null }).deletedAt;

/**
 * Makes a draft a task again (a new one, IDs aren't reused after a purge): in the list it was in
 * if that's still there and this user can write it, else in the Inbox (`inboxId`), with the
 * comments and subtasks kept with it. A comment kept on its own goes back on its task if that's
 * still here, else on a task made for it. Then the draft is gone. Returns the task's ID.
 */
export async function restoreDraft(
  engine: SyncEngine,
  id: string,
  inboxId: string,
): Promise<string> {
  const kept = await engine.rescued();
  const draft = await draftOf(engine, kept, id);
  if (!draft) throw new Error(`No draft ${id}`);
  const left = new Map<string, LocalRecord[]>();
  for (const r of await engine.storage.bySpace(draft.spaceId))
    if (r.payload?.type === 'comment' && draft.left.includes(r.id))
      left.set(r.payload.fields.item, [...(left.get(r.payload.fields.item) ?? []), r]);
  const byId = new Map(kept.map((k) => [k.id, k]));
  const roles = new Map((await engine.spaces()).map((s) => [s.id, s.role]));
  const list = await engine.storage.get(draft.spaceId);
  const there = live(list, 'list', draft.spaceId) && roles.get(draft.spaceId) !== 'viewer';
  const spaceId = there ? draft.spaceId : inboxId;

  const restoreItem = async (k: Rescued, parent: string | null): Promise<string> => {
    const f = (k.payload as ItemPayload).fields;
    const section =
      f.section && there && live(await engine.storage.get(f.section), 'section', spaceId)
        ? f.section
        : null;
    const copy = await createItem(engine, spaceId, {
      ...f,
      attachments: {},
      section,
      parent,
      deletedAt: null,
      // Links to it go on working.
      formerIds: [...(f.formerIds ?? []), k.id].slice(-MAX_FORMER_IDS),
      ...(there ? {} : { assignee: null, assignedBy: null }),
    });
    const attachments = await copyFiles(engine, k.spaceId, spaceId, copy, f.attachments);
    if (Object.keys(attachments).length) await updateFields(engine, 'item', copy, { attachments });
    // Those left behind come along: under it in the same list, or copied over to another.
    for (const r of left.get(k.id) ?? [])
      if (r.spaceId === spaceId) await updateFields(engine, 'comment', r.id, { item: copy });
      else await moveComment(engine, r, { id: copy, spaceId });
    for (const c of kept) {
      const p = c.payload;
      if (p.type === 'comment' && p.fields.item === k.id)
        await restoreComment(engine, c, { id: copy, spaceId });
      else if (p.type === 'item' && p.fields.parent === k.id && draft.with.includes(c.id))
        await restoreItem(c, copy);
    }
    return copy;
  };

  const k = byId.get(id)!;
  let task: string;
  if (draft.type === 'item') {
    const f = (k.payload as ItemPayload).fields;
    const parent = f.parent && there ? await engine.storage.get(f.parent) : undefined;
    task = await restoreItem(k, parent && live(parent, 'item', spaceId) ? parent.id : null);
  } else {
    const on = await engine.storage.get(draft.item!);
    if (on?.payload?.type === 'item' && roles.get(on.spaceId) !== 'viewer') {
      task = on.id;
      await restoreComment(engine, k, on);
    } else {
      task = await createItem(engine, spaceId, { title: '', order: 'a0' });
      await restoreComment(engine, k, { id: task, spaceId });
    }
  }
  await engine.forgetRescued([id, ...draft.with]);
  return task;
}

/** A kept comment, again: a new one on task `on`, with its files where they can be copied */
async function restoreComment(engine: SyncEngine, k: Rescued, on: { id: string; spaceId: string }) {
  const f = (k.payload as CommentPayload).fields;
  const id = await createComment(engine, on.id, {
    body: f.body,
    author: f.author,
    createdAt: f.createdAt,
    ...(f.via === 'mcp' ? { via: f.via } : {}),
  });
  const attachments = await copyFiles(engine, k.spaceId, on.spaceId, id, f.attachments);
  if (Object.keys(attachments).length || f.editedAt)
    await updateFields(engine, 'comment', id, {
      ...(Object.keys(attachments).length ? { attachments } : {}),
      ...(f.editedAt ? { editedAt: f.editedAt } : {}),
    });
}

/** A draft as `drafts` makes it, with what's left of it in its list */
async function draftOf(engine: SyncEngine, kept: Rescued[], id: string) {
  const spaceId = kept.find((k) => k.id === id)?.spaceId;
  if (!spaceId) return undefined;
  return drafts(kept, await engine.storage.bySpace(spaceId)).find((d) => d.id === id);
}

/**
 * Lets a draft go, with what was kept along with it: gone from this device for good (it never
 * reached the server). Comments left on it are deleted for good everywhere.
 */
export async function letGoDraft(engine: SyncEngine, id: string): Promise<void> {
  const draft = await draftOf(engine, await engine.rescued(), id);
  await engine.forgetRescued(draft ? [id, ...draft.with] : [id]);
  if (draft?.left.length) await engine.purge(draft.left);
}
