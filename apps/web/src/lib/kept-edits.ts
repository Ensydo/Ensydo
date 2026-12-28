import {
  changeChecklist,
  completeItem,
  createItem,
  mergeText,
  orderAtEnd,
  randomUuid,
  RecordTooLargeError,
  timeOf,
  trashTree,
  updateChecklist,
  updateItem,
  type ChecklistChange,
  type Due,
  type ItemValues,
  type SyncEngine,
} from '@ensydo/kernel';
import { getSealedItem, setSealedItem } from './sealed-local';
import { hotListFromStorage } from './tasks';
import { onGoing } from './unsaved';

/**
 * Titles and descriptions whose write isn't done as the page goes away, kept for the next start
 * (en3EsuCf). `unsaved.ts` hands on what's typed on `pagehide`, but storing it takes several
 * turns (the edit queue, the kernel, IndexedDB), and a page reloaded or closed gets none: the
 * last words typed were lost. So what's still being written then goes to localStorage, which is
 * written in the same turn, sealed like the database (sealed-local.ts), and the next start of
 * the app writes it (`restore`). Gone again as soon as its write is done.
 *
 * So are the ticks, new tasks, checklist lines, field changes and deletes still under way (`Act`,
 * wfgdxuBA): a tick is stored only after its pause (the box shows it for ~0.3 s before the row
 * moves), so one made right before closing the tab was lost although it had been seen.
 */

type TextField = 'title' | 'body';
interface TextEdit {
  id: string;
  field: TextField;
  /** What the task had when this was typed */
  from: string;
  to: string;
}

/** A change that isn't text: done again at the next start unless the task shows it's done */
export type Act = Doing & {
  /**
   * When the fields it changes were last changed before it (`stampsOf`): changed again since, by
   * another tab or device, they stay as they are
   */
  since?: Stamps;
  /** What acts before it stored meanwhile: not somebody else's change */
  own?: Left[];
};
/** What an act left in its task: a field with its value, or whatever it has now */
type Left = [field: string, value?: unknown];
type Doing =
  /** Ticked off; `start`: its day then. A repeating task that moved on has another one. */
  | { id: string; op: 'done'; start: Due | null; at: string }
  /** A checklist line added, edited or ticked; `was`: the text an edit was typed over */
  | { id: string; op: 'line'; change: LineChange; was?: string }
  /**
   * A new task or subtask; without an `order` it goes to the end of its section. `drafted`: it was
   * saved as it was written (kept-draft.svelte.ts), between these times, and that goes with it.
   * `files`: it has some, which only that saved one holds.
   */
  | {
      id: string;
      op: 'new';
      list: string;
      values: NewValues;
      checklist?: NewLines;
      drafted?: Drafted;
      files?: boolean;
    }
  /** Fields but the text ones */
  | { id: string; op: 'set'; to: Fields }
  /** Put in the trash, with its subtasks */
  | { id: string; op: 'trash' };
type NewValues = Partial<ItemValues> & { title: string };
type NewLines = Parameters<typeof updateChecklist>[2];
type Fields = Record<string, unknown>;
type Drafted = [from: number, to: number];
/** What new tasks were saved as while they were written, between two times (kept-draft.svelte.ts) */
export interface SavedDrafts {
  hasFiles(from: number, to: number): Promise<boolean>;
  drop(from: number, to: number): Promise<unknown>;
}
type Stamps = Record<string, string>;
type LineChange = Extract<ChecklistChange, { op: 'add' | 'edit' | 'tick' }>;

const sameDay = (a: Due | null | undefined, b: Due | null) =>
  a?.date === b?.date && (a?.time ?? null) === (b?.time ?? null);

/** Two values as they're stored (plain JSON; no value is null) */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** When each of `fields` was last changed in a stored task */
export const stampsOf = (stored: Parameters<typeof timeOf>[0], fields: readonly string[]): Stamps =>
  Object.fromEntries(fields.map((f) => [f, timeOf(stored, f)]));

/** `Left` by a tick, with any value: a repeating task moves on in these (the kernel's next_changes) */
const TICKED: Left[] = [
  ['completedAt'],
  ['start'],
  ['deadline'],
  ['repeat'],
  ['repeatEnd'],
  ['snoozedUntil'],
  ['checklist'],
];

/** What an act leaves in the task (a checklist line's text by its ID) */
function leaves(act: Act): Left[] {
  if (act.op === 'set') return Object.entries(act.to);
  if (act.op === 'new') return Object.entries(act.values);
  if (act.op === 'done') return TICKED;
  if (act.op === 'trash') return [['deletedAt']];
  const { change } = act;
  return change.op === 'tick'
    ? [[`done ${change.line!}`]]
    : [[`line ${change.line!}`, change.text]];
}

const PREFIX = 'ensydo:typed:';
const ACTS = 'ensydo:acted:';

function keysOf(db: string, prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${prefix}${db}:`));
  } catch {
    return [];
  }
}

function rawItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export class KeptEdits {
  /**
   * A key per page: two tabs going away don't write over each other's. Made when it's first used:
   * this module loads before the kernel.
   */
  #page: string | undefined;
  /** Text edits being written, in the order they were made, by database */
  readonly #writing = new Map<string, Set<TextEdit>>();
  /** Those in localStorage now, by database, and how they're written there */
  readonly #kept = new Map<string, { edits: TextEdit[]; raw: string | null }>();

  /** Acts being written, as `#writing` */
  readonly #acting = new Map<string, Set<Act>>();
  /** Those in localStorage now, by database, and how they're written there */
  readonly #keptActs = new Map<string, { acts: Act[]; raw: string | null }>();
  /** Kept ones another page has done */
  readonly #taken = new WeakSet<Act | TextEdit>();

  #key = (db: string, prefix = PREFIX) => `${prefix}${db}:${(this.#page ??= randomUuid())}`;

  #keepActs(db: string) {
    this.#lookTaken(db);
    const acts = this.#acting.get(db);
    if (acts?.size) {
      const key = this.#key(db, ACTS);
      setSealedItem(key, JSON.stringify([...acts]));
      this.#keptActs.set(db, { acts: [...acts], raw: rawItem(key) });
    } else if (this.#keptActs.delete(db)) setSealedItem(this.#key(db, ACTS), null);
  }

  #keep(db: string) {
    this.#lookTaken(db);
    const edits = this.#writing.get(db);
    if (edits?.size) {
      setSealedItem(this.#key(db), JSON.stringify([...edits]));
      this.#kept.set(db, { edits: [...edits], raw: rawItem(this.#key(db)) });
    } else if (this.#kept.delete(db)) setSealedItem(this.#key(db), null);
  }

  /** The page goes away: keeps what's still being written. */
  keep() {
    for (const db of this.#writing.keys()) this.#keep(db);
    for (const db of this.#acting.keys()) this.#keepActs(db);
  }

  /**
   * Notes what's being done in `db` until `write` is done. One that fails is let go
   * (the screen says so and shows what's stored), but stays kept if the page is going away: that
   * can make it fail.
   *
   * Returns whether another page has done it since: this one was left, not closed (a phone's
   * browser, Back to it), and the app started in another tab. Done here too, a repeating task
   * would move on twice.
   */
  noteAct(db: string, act: Act, write: Promise<unknown>): () => boolean {
    const all = this.#acting.get(db) ?? new Set();
    this.#acting.set(db, all.add(act));
    write.then(
      () => {
        // Those after it were noted before it was stored: what it stored isn't a change since.
        const acts = [...all];
        for (const later of acts.slice(acts.indexOf(act) + 1))
          if (later.id === act.id) (later.own ??= []).push(...leaves(act));
        all.delete(act);
        if (this.#keptActs.has(db)) this.#keepActs(db);
      },
      () => all.delete(act),
    );
    return () => {
      this.#lookTaken(db);
      return this.#taken.has(act);
    };
  }

  /**
   * Lets go of what this page kept in `db` once another one did it (`noteAct`): only that, not
   * what was typed or done here since.
   */
  #lookTaken(db: string) {
    const typed = this.#kept.get(db);
    if (typed && rawItem(this.#key(db)) !== typed.raw) {
      this.#kept.delete(db);
      for (const edit of typed.edits) {
        this.#taken.add(edit);
        this.#writing.get(db)?.delete(edit);
      }
    }
    const kept = this.#keptActs.get(db);
    if (!kept || rawItem(this.#key(db, ACTS)) === kept.raw) return;
    this.#keptActs.delete(db);
    for (const act of kept.acts) {
      this.#taken.add(act);
      this.#acting.get(db)?.delete(act);
    }
  }

  /**
   * Notes a checklist change (`noteAct`); `lines`: the checklist as it was, `stored`: its line as
   * it's stored now
   */
  noteLine(
    db: string,
    id: string,
    change: ChecklistChange,
    lines: readonly { id: string; text: string }[],
    write: Promise<unknown>,
    stored?: Parameters<typeof stampsOf>[0],
  ): () => boolean {
    // (Without its ID an added line couldn't be told from one stored after all.)
    if (change.op === 'add' ? !change.line : change.op !== 'edit' && change.op !== 'tick')
      return () => false;
    const was = change.op === 'edit' ? lines.find((l) => l.id === change.line)?.text : undefined;
    const since = change.op === 'tick' && stored ? stampsOf(stored, ['done']) : undefined;
    return this.noteAct(db, { id, op: 'line', change: change as LineChange, was, since }, write);
  }

  /**
   * Notes a task's title or description being stored in `db` until `write` is done. One that
   * fails stays noted: a page going away can make it fail. Returns as `noteAct`.
   */
  note(
    db: string,
    task: { id: string; title: string; body: string },
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
  ): () => boolean {
    const edits = (['title', 'body'] as const).flatMap((field): TextEdit[] => {
      const to = changes[field];
      return to === undefined ? [] : [{ id: task.id, field, from: task[field], to }];
    });
    if (!edits.length) return () => false;
    const all = this.#writing.get(db) ?? new Set();
    this.#writing.set(db, all);
    for (const e of edits) all.add(e);
    write.then(
      () => {
        // With them goes what was typed before in the same field: each edit is the whole text, so
        // an earlier one that failed mustn't come back at the next start.
        const older = [...all];
        for (const e of edits)
          for (const o of older.slice(0, older.indexOf(e) + 1))
            if (o.id === e.id && o.field === e.field) all.delete(o);
        if (this.#kept.has(db)) this.#keep(db);
      },
      () => {},
    );
    return () => {
      this.#lookTaken(db);
      return this.#taken.has(edits[0]!);
    };
  }

  /** Notes a task's other fields being stored (`noteAct`); `stored`: the task as it's stored, if it is */
  noteFields(
    db: string,
    id: string,
    stored: Parameters<typeof stampsOf>[0] | undefined,
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
  ): () => boolean {
    const { title: _, body: __, ...to } = changes;
    const fields = Object.keys(to);
    if (!fields.length) return () => false;
    const since = stored && stampsOf(stored, fields);
    return this.noteAct(db, { id, op: 'set', to, since }, write);
  }

  /**
   * Writes what a page that went away hadn't stored in `db` (at a start, before anything shows).
   * A title changed since stays as it is; a description is merged with what it is now, as one
   * typed while another came in is (edit-buffer). Edits stored after all (the page went away
   * between its write and clearing them here) are left out: merged again, their text would be
   * there twice. Two tabs starting at once: the first does it, the other goes on without (it isn't
   * waited for: a tab that's asleep would hold up the screen).
   */
  async restore(db: string, engine: SyncEngine, drafts?: SavedDrafts): Promise<void> {
    const all = () => this.#restoreAll(db, engine, drafts);
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks || !keysOf(db, ACTS).concat(keysOf(db, PREFIX)).length) return all();
    await locks.request(`ensydo:kept:${db}`, { ifAvailable: true }, (lock) =>
      lock ? all() : undefined,
    );
  }

  async #restoreAll(db: string, engine: SyncEngine, drafts?: SavedDrafts) {
    let failed: unknown;
    /** Tasks with an act that failed: what was done to them after it waits for it */
    const waiting = new Set<string>();
    // Acts first: a new task's text may have been typed over since.
    for (const [prefix, restore] of [
      [ACTS, this.#restoreActs],
      [PREFIX, this.#restoreKey],
    ] as const)
      for (const key of keysOf(db, prefix)) {
        if (key === this.#key(db, prefix)) continue;
        try {
          await restore.call(this, key, engine, waiting, drafts);
        } catch (err) {
          // Stays for the next start; the other pages' are written all the same.
          failed ??= err;
        }
      }
    if (failed) throw failed;
  }

  /** Does the kept acts that weren't stored: each at most once, however often */
  async #restoreActs(key: string, engine: SyncEngine, waiting: Set<string>, drafts?: SavedDrafts) {
    const kept = getSealedItem(key);
    if (kept === null) return;
    /** By task: what the acts before left in it (two quick ones, one lost) */
    const passed = new Map<string, Left[]>();
    /**
     * Only these stay for the next start (with the later ones to the same task): the others may
     * be undone or changed until then
     */
    const left: Act[] = [];
    let failed: unknown;
    for (const act of JSON.parse(kept) as Act[]) {
      const own = [...(passed.get(act.id) ?? []), ...(act.own ?? [])];
      if (waiting.has(act.id)) {
        left.push({ ...act, own });
        continue;
      }
      try {
        const saved = act.op === 'new' && act.drafted;
        const there = async () => !!(await engine.storage.get(act.id));
        // Its files are only in what was saved of it: that opens as the next new task, whole.
        if (saved && act.files && (await drafts?.hasFiles(...saved)) && !(await there())) continue;
        passed.set(act.id, [...own, ...(await this.#redo(act, engine, own))]);
        // (Not added, its list gone: what was saved is all there is of it.)
        if (saved && !act.files && (await there())) await drafts?.drop(...saved);
      } catch (err) {
        failed ??= err;
        // (One too large never fits: not tried again at every start.)
        if (err instanceof RecordTooLargeError) continue;
        left.push({ ...act, own });
        waiting.add(act.id);
      }
    }
    setSealedItem(key, left.length ? JSON.stringify(left) : null);
    if (failed) throw failed;
  }

  /**
   * `own`: what the acts before it left in the task. Returns what this one left there, now or
   * before the page went (nothing where it was changed since).
   */
  async #redo(act: Act, engine: SyncEngine, own: readonly Left[]): Promise<Left[]> {
    const record = await engine.storage.get(act.id);
    const payload = record?.payload;
    if (act.op === 'new' && !record) {
      await this.#addKept(act, engine);
      return leaves(act);
    }
    if (payload?.type !== 'item') return [];
    const now = payload.fields;
    /** Whether a field is as it was before the act, or as one before it left it */
    const untouched = (field: string) => {
      const value = (now as Fields)[field];
      if (own.some(([f, ...v]) => f === field && (!v.length || same(v[0], value)))) return true;
      return !act.since || stampsOf(payload, [field])[field] === act.since[field];
    };
    // In the trash: only an Undo that brings it back.
    if (now.deletedAt && !(act.op === 'set' && 'deletedAt' in act.to))
      return act.op === 'trash' ? leaves(act) : [];
    if (act.op === 'new') {
      // Added, but not all of its checklist yet: that's a write of its own.
      const missing = Object.entries(act.checklist ?? {}).filter(([l]) => !now.checklist?.[l]);
      if (missing.length) await updateChecklist(engine, act.id, Object.fromEntries(missing));
      return leaves(act);
    }
    if (act.op === 'trash') {
      if (!untouched('deletedAt')) return [];
      await trashTree(engine, act.id);
      return leaves(act);
    }
    if (act.op === 'done') {
      // Done already, or a repeating one that has moved on: stored after all.
      if (now.completedAt || (now.repeat && !sameDay(now.start, act.start))) return leaves(act);
      if (!untouched('completedAt') || (now.repeat && !untouched('start'))) return [];
      await completeItem(engine, act.id, new Date(act.at));
      return leaves(act);
    }
    if (act.op === 'set') {
      const is = (field: string, to: unknown) => same((now as Fields)[field], to);
      const left = Object.entries(act.to).filter(([f, to]) => is(f, to) || untouched(f));
      const changes = left.filter(([f, to]) => !is(f, to));
      if (changes.length) await updateItem(engine, act.id, Object.fromEntries(changes));
      return left;
    }
    const { change, was } = act;
    const entry = now.checklist?.[change.line!];
    const line = entry?.fields;
    if (change.op === 'add' && line) return leaves(act);
    if (change.op !== 'add' && (!line || line.deletedAt)) return [];
    // Edited since (another device): that text stays, as a title does.
    const mine = own.flatMap(([f, text]) => (f === `line ${change.line!}` ? [text] : []));
    if (change.op === 'edit' && was !== undefined && ![was, ...mine].includes(line!.text))
      return line!.text === change.text ? leaves(act) : [];
    if (change.op === 'tick') {
      if (!!line!.done === change.done) return leaves(act);
      const known = own.some(([f]) => f === `done ${change.line!}` || f === 'checklist');
      if (!known && act.since && stampsOf(entry!, ['done']).done !== act.since.done) return [];
    }
    await changeChecklist(engine, act.id, change);
    return leaves(act);
  }

  async #restoreKey(key: string, engine: SyncEngine, waiting: Set<string>) {
    const kept = getSealedItem(key);
    // Can't be opened now: left for a start that can, never dropped
    if (kept === null) return;
    const byField = new Map<string, TextEdit[]>();
    for (const e of JSON.parse(kept) as TextEdit[]) {
      const of = `${e.id}:${e.field}`;
      byField.set(of, [...(byField.get(of) ?? []), e]);
    }
    for (const [of, edits] of byField) {
      const { id, field } = edits[0]!;
      const payload = (await engine.storage.get(id))?.payload;
      if (payload?.type !== 'item') {
        // Not added yet, that failed: its text goes in after it.
        if (!waiting.has(id)) byField.delete(of);
        continue;
      }
      const now = payload.fields[field] ?? '';
      const at = edits.findLastIndex((e) => e.to === now || e.from === now);
      // None matches: from the last text they were typed over on, not from a failed edit before it.
      const run = edits.findLastIndex((e, i) => i === 0 || e.from !== edits[i - 1]!.to);
      const left = edits.slice(at < 0 ? run : edits[at]!.to === now ? at + 1 : at);
      if (!left.length) {
        byField.delete(of);
        continue;
      }
      const from = left[0]!.from;
      const to = left.at(-1)!.to;
      const text = now === from ? to : field === 'body' ? mergeText(now, from, to) : now;
      if (text === now) {
        byField.delete(of);
        continue;
      }
      // Noted as what it's about to become: a start cut off here doesn't merge it in again.
      byField.set(of, [{ id, field, from: now, to: text }]);
      setSealedItem(key, JSON.stringify([...byField.values()].flat()));
      await updateItem(engine, id, { [field]: text });
      byField.delete(of);
    }
    const rest = [...byField.values()].flat();
    setSealedItem(key, rest.length ? JSON.stringify(rest) : null);
  }

  async #addKept(act: Extract<Act, { op: 'new' }>, engine: SyncEngine) {
    const list = await hotListFromStorage(engine.storage, act.list);
    // (Gone meanwhile, on another device: nowhere to put it.)
    if (!list) return;
    const order = act.values.order ?? orderAtEnd(list, act.values.section ?? null);
    await createItem(engine, act.list, { ...act.values, order }, act.id);
    if (act.checklist) await updateChecklist(engine, act.id, act.checklist);
  }

  /** The database is deleted (a logout): what's kept for it goes too. */
  forget(db: string) {
    this.#writing.delete(db);
    this.#kept.delete(db);
    this.#acting.delete(db);
    this.#keptActs.delete(db);
    for (const key of [...keysOf(db, PREFIX), ...keysOf(db, ACTS)]) setSealedItem(key, null);
  }
}

export const keptEdits = new KeptEdits();
onGoing(() => keptEdits.keep());
