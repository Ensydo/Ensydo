import { currentTime } from '../host';
import { COLD_DAYS } from '../../data/sync/storage';
import { kernelFunction } from '../../port';

import type { LocalRecord, StorageAdapter } from '../../types/sync/storage';
import type { Payload, Stamped } from '../../types/schema';
import type * as $merge from '../../types/merge';
import type * as $canonical from '../../types/canonical';

const normalize = kernelFunction<typeof $merge.normalize>('merge.ts', 'normalize');
const canonicalJson = kernelFunction<typeof $canonical.canonicalJson>(
  'canonical.ts',
  'canonicalJson',
);

/**
 * The empty values of the fields of an item and of a list that are never null (the kernel's
 * `empty_value`, crates/ensydo-types; test/empty-values.test.ts compares the two).
 */
const EMPTY: Readonly<Record<'item' | 'list', Readonly<Record<string, unknown>>>> = {
  item: {
    kind: 'task',
    body: '',
    priority: 0,
    someday: false,
    evening: false,
    cancelled: false,
    checklistMode: false,
    reminders: [],
    deadlineReminders: [],
    tags: [],
  },
  list: { description: '' },
};

type Fields = Record<string, unknown>;

/** `fields` of an item or a list with the empty value for each that's null and has one */
function fill(type: 'item' | 'list', fields: Fields): Fields {
  const empty = EMPTY[type];
  let out: Fields | undefined;
  for (const name in empty)
    if (fields[name] === null) (out ??= { ...fields })[name] = structuredClone(empty[name]);
  return out ?? fields;
}

/** What a template holds of a list and its tasks, filled the same way */
function fillContent(content: Fields): Fields {
  const list = fill('list', content);
  if (!Array.isArray(list.tasks)) return list;
  const before = list.tasks as ({ fields?: Fields } | null)[];
  const tasks = before.map((t) => {
    const fields = t?.fields && fill('item', t.fields);
    return fields === t?.fields ? t : { ...t, fields };
  });
  return tasks.some((t, i) => t !== before[i]) ? { ...list, tasks } : list;
}

/**
 * A payload of an item, a list or a template with the empty value for each field that's null and
 * has one (the kernel's `fill_empty`), the same object if there is none.
 */
function filled<P extends Payload | null>(p: P): P {
  const fields = (p as Partial<Stamped> | null)?.fields as Fields | undefined;
  if (!p || !fields) return p;
  let out = fields;
  if (p.type === 'item' || p.type === 'list') out = fill(p.type, fields);
  else if (p.type === 'template' && fields.content) {
    const content = fillContent(fields.content as Fields);
    if (content !== fields.content) out = { ...fields, content };
  }
  return out === fields ? p : ({ ...p, fields: out } as P);
}

/**
 * A record as read from local storage, with an item's two names of the start date made one and
 * the empty values of an item's and a list's fields filled in, in its last synced version too
 * (`normalize`, docs/decisions.md). Stored records are like that already, unless a client from
 * before wrote to the same storage since (an old tab open next to a new one, an old CLI binary):
 * its change of `due` reads right too. Otherwise it costs a look at a few small values.
 */
export function withStart<R extends LocalRecord | undefined>(r: R): R {
  if (!r) return r;
  const synced = filled(r.synced);
  const rec = synced === r.synced ? r : { ...r, synced };
  const p = rec.payload;
  if (p?.type === 'template') return { ...rec, payload: normalize(p) };
  if (p?.type !== 'item' && p?.type !== 'list') return rec;
  if (filled(p) !== p) return { ...rec, payload: normalize(p) };
  if (p.type === 'list') return rec;
  const f = p.fields as Fields;
  const ts = (p as Stamped).ts ?? {};
  if (canonicalJson(f.start) === canonicalJson(f.due) && ts.start === ts.due) return rec;
  return { ...rec, payload: normalize(p) };
}

/** Items completed before this time (ISO) are cold */
export const coldCutoff = (now = currentTime()) =>
  new Date(now - COLD_DAYS * 24 * 60 * 60 * 1000).toISOString();

/**
 * The completion time a record is cold by: an item's `completedAt`, compared as a string with
 * `coldCutoff`, as the storage indexes do. What makes a record cold is its own data, which every
 * client writes (an old one too), so no flag can go stale.
 */
export function completedAtOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  if (p?.type !== 'item') return null;
  const at = (p.fields as { completedAt?: unknown }).completedAt;
  return typeof at === 'string' ? at : null;
}

export const isCold = (r: LocalRecord | undefined, cutoff: string) => {
  const at = completedAtOf(r);
  return at !== null && at < cutoff;
};

/**
 * Records the apps read after the first screen (ZnGKmo13): history chunks, and comments (of
 * tasks that aren't hot: a hot task's are read at start with it). Never cold: once read, they
 * stay.
 */
export const isLater = (r: LocalRecord | undefined) =>
  r?.payload?.type === 'log' || r?.payload?.type === 'comment';

/** What `StorageAdapter.hotOf` returns of a space: neither cold nor read later */
export const isHotRecord = (r: LocalRecord, cutoff: string) => !isLater(r) && !isCold(r, cutoff);

/** The task a comment is on (its `item`), if it's a comment */
export function commentTaskOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  return p?.type === 'comment' ? p.fields.item : null;
}

/** The parent task an item names, if any */
export function parentOf(r: LocalRecord | undefined): string | null {
  const p = r?.payload;
  if (p?.type !== 'item') return null;
  const parent = (p.fields as { parent?: unknown }).parent;
  return typeof parent === 'string' ? parent : null;
}

/**
 * The records the apps start with: all but the cold ones, with the cold ones that show next to
 * hot ones anyway: done subtasks of an open task (shown under it) and the parents of hot
 * subtasks (an open subtask of a long-done task shows under it, not on its own).
 */
export async function readHot(
  storage: StorageAdapter,
  cutoff: string,
  /** Leave out what can be read after the first screen (`StorageAdapter.hot`) */
  defer = false,
): Promise<LocalRecord[]> {
  const records = await storage.hot(cutoff, defer);
  const ids = new Set(records.map((r) => r.id));
  let added = records;
  while (added.length) {
    const open = added.filter((r) => r.payload?.type === 'item' && !completedAtOf(r));
    const parents = [...new Set(added.map(parentOf))].filter(
      (id): id is string => !!id && !ids.has(id),
    );
    const found = [
      ...(open.length
        ? await storage.coldChildren(
            cutoff,
            open.map((r) => r.id),
          )
        : []),
      ...(parents.length ? await storage.getMany(parents) : []).filter(
        (r): r is LocalRecord => !!r,
      ),
    ];
    added = [];
    for (const r of found)
      if (!ids.has(r.id)) {
        ids.add(r.id);
        added.push(r);
      }
    records.push(...added);
  }
  return records;
}

export class MemoryStorage implements StorageAdapter {
  private records = new Map<string, LocalRecord>();
  private meta = new Map<string, string>();

  // structuredClone, not JSON: pending records hold their ciphertext as bytes.
  private clone = <T>(x: T): T => (x === undefined ? x : structuredClone(x));

  async get(id: string) {
    return withStart(this.clone(this.records.get(id)));
  }
  async getMany(ids: string[]) {
    return Promise.all(ids.map((id) => this.get(id)));
  }
  async all() {
    return this.every();
  }
  /** What the other adapters read by index: not through `all`, so a test can count what reads all */
  private every() {
    return [...this.records.values()].map((r) => withStart(this.clone(r)));
  }
  async hot(cutoff: string) {
    return this.every().filter((r) => !isCold(r, cutoff));
  }
  async cold(cutoff: string, spaceId?: string) {
    return this.every().filter(
      (r) => isCold(r, cutoff) && (spaceId === undefined || r.spaceId === spaceId),
    );
  }
  async coldCount(cutoff: string, spaceId?: string) {
    return (await this.cold(cutoff, spaceId)).length;
  }
  async coldChildren(cutoff: string, parents: string[]) {
    const of = new Set(parents);
    return (await this.cold(cutoff)).filter((r) => of.has(parentOf(r) ?? ''));
  }
  async childrenOf(parents: string[]) {
    const of = new Set(parents);
    return [...this.records.values()]
      .filter((r) => of.has(parentOf(r) ?? commentTaskOf(r) ?? ''))
      .map((r) => withStart(this.clone(r)));
  }
  async bySpace(spaceId: string) {
    return [...this.records.values()]
      .filter((r) => r.spaceId === spaceId)
      .map((r) => withStart(this.clone(r)));
  }
  async listRecords() {
    return [...this.records.values()]
      .filter((r) => r.id === r.spaceId && r.payload?.type === 'list')
      .map((r) => withStart(this.clone(r)));
  }
  async hotOf(spaceId: string, cutoff: string) {
    return [...this.records.values()]
      .filter((r) => r.spaceId === spaceId && isHotRecord(r, cutoff))
      .map((r) => withStart(this.clone(r)));
  }
  async dirty() {
    return this.every().filter((r) => r.dirty && r.payload);
  }
  async pending() {
    return this.every().filter((r) => r.pending);
  }
  async modify(
    ids: string[],
    fn: (current: LocalRecord | undefined, id: string) => LocalRecord | undefined,
  ) {
    // All or nothing, like a database transaction: write only once every `fn` returned.
    const next = ids.map((id) => fn(withStart(this.clone(this.records.get(id))), id));
    ids.forEach((id, i) => {
      const r = next[i];
      if (r) this.records.set(id, this.clone(r));
    });
  }
  async remove(ids: string[]) {
    for (const id of ids) this.records.delete(id);
  }
  async removeUnchanged(revs: Map<string, number>) {
    const changed: string[] = [];
    for (const [id, rev] of revs) {
      const cur = this.records.get(id);
      if (cur && cur.rev !== rev) changed.push(id);
      else this.records.delete(id);
    }
    return changed;
  }
  async getMeta(key: string) {
    return this.meta.get(key);
  }
  async setMeta(key: string, value: string) {
    this.meta.set(key, value);
  }
  async updateMeta(key: string, fn: (current: string | undefined) => string | undefined) {
    const next = fn(this.meta.get(key));
    if (next !== undefined) this.meta.set(key, next);
  }
  async clear() {
    this.records.clear();
    this.meta.clear();
  }
}
