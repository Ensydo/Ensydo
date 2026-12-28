import {
  changeChecklist,
  completeItem,
  createItem,
  mergeText,
  orderAtEnd,
  randomUuid,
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
export type Act =
  /** Ticked off; `start`: its day then. A repeating task that moved on has another one. */
  | { id: string; op: 'done'; start: Due | null; at: string }
  /** A checklist line added, edited or ticked; `was`: the text an edit was typed over */
  | { id: string; op: 'line'; change: LineChange; was?: string }
  /** A new task or subtask; without an `order` it goes to the end of its section */
  | { id: string; op: 'new'; list: string; values: NewValues; checklist?: NewLines }
  /** Fields but the text ones; `was`: what was stored before */
  | { id: string; op: 'set'; was: Fields; to: Fields }
  /** Put in the trash, with its subtasks */
  | { id: string; op: 'trash' };
type NewValues = Partial<ItemValues> & { title: string };
type NewLines = Parameters<typeof updateChecklist>[2];
type Fields = Record<string, unknown>;
type LineChange = Extract<ChecklistChange, { op: 'add' | 'edit' | 'tick' }>;

const sameDay = (a: Due | null | undefined, b: Due | null) =>
  a?.date === b?.date && (a?.time ?? null) === (b?.time ?? null);

/** Two values as they're stored (plain JSON; no value is null) */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const PREFIX = 'ensydo:typed:';
const ACTS = 'ensydo:acted:';

function keysOf(db: string, prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${prefix}${db}:`));
  } catch {
    return [];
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
  /** The databases whose edits are in localStorage now */
  readonly #kept = new Set<string>();

  /** Acts being written, as `#writing` */
  readonly #acting = new Map<string, Set<Act>>();
  /** The databases whose acts are in localStorage now */
  readonly #keptActs = new Set<string>();

  #key = (db: string, prefix = PREFIX) => `${prefix}${db}:${(this.#page ??= randomUuid())}`;

  #keepActs(db: string) {
    const acts = this.#acting.get(db);
    if (acts?.size) {
      setSealedItem(this.#key(db, ACTS), JSON.stringify([...acts]));
      this.#keptActs.add(db);
    } else if (this.#keptActs.delete(db)) setSealedItem(this.#key(db, ACTS), null);
  }

  #keep(db: string) {
    const edits = this.#writing.get(db);
    if (edits?.size) {
      setSealedItem(this.#key(db), JSON.stringify([...edits]));
      this.#kept.add(db);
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
   */
  noteAct(db: string, act: Act, write: Promise<unknown>) {
    const all = this.#acting.get(db) ?? new Set();
    this.#acting.set(db, all.add(act));
    write.then(
      () => {
        all.delete(act);
        if (this.#keptActs.has(db)) this.#keepActs(db);
      },
      () => all.delete(act),
    );
  }

  /** Notes a checklist change (`noteAct`); `lines`: the checklist as it was */
  noteLine(
    db: string,
    id: string,
    change: ChecklistChange,
    lines: readonly { id: string; text: string }[],
    write: Promise<unknown>,
  ) {
    // (Without its ID an added line couldn't be told from one stored after all.)
    if (change.op === 'add' ? !change.line : change.op !== 'edit' && change.op !== 'tick') return;
    const was = change.op === 'edit' ? lines.find((l) => l.id === change.line)?.text : undefined;
    this.noteAct(db, { id, op: 'line', change: change as LineChange, was }, write);
  }

  /**
   * Notes a task's title or description being stored in `db` until `write` is done. One that
   * fails stays noted: a page going away can make it fail.
   */
  note(
    db: string,
    task: { id: string; title: string; body: string },
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
  ) {
    const edits = (['title', 'body'] as const).flatMap((field): TextEdit[] => {
      const to = changes[field];
      return to === undefined ? [] : [{ id: task.id, field, from: task[field], to }];
    });
    if (!edits.length) return;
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
  }

  /** Notes a task's other fields being stored (`noteAct`); `stored`: its record's fields now */
  noteFields(
    db: string,
    id: string,
    stored: Fields,
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
  ) {
    const { title: _, body: __, ...to } = changes;
    const was = Object.fromEntries(Object.keys(to).map((f) => [f, stored[f] ?? null]));
    if (Object.keys(to).length) this.noteAct(db, { id, op: 'set', was, to }, write);
  }

  /**
   * Writes what a page that went away hadn't stored in `db` (at a start, before anything shows).
   * A title changed since stays as it is; a description is merged with what it is now, as one
   * typed while another came in is (edit-buffer). Edits stored after all (the page went away
   * between its write and clearing them here) are left out: merged again, their text would be
   * there twice.
   */
  async restore(db: string, engine: SyncEngine): Promise<void> {
    let failed: unknown;
    // Acts first: a new task's text may have been typed over since.
    for (const [prefix, restore] of [
      [ACTS, this.#restoreActs],
      [PREFIX, this.#restoreKey],
    ] as const)
      for (const key of keysOf(db, prefix)) {
        if (key === this.#key(db, prefix)) continue;
        try {
          await restore.call(this, key, engine);
        } catch (err) {
          // Stays for the next start; the other pages' are written all the same.
          failed ??= err;
        }
      }
    if (failed) throw failed;
  }

  /** Does the kept acts that weren't stored: each at most once, however often */
  async #restoreActs(key: string, engine: SyncEngine) {
    const kept = getSealedItem(key);
    if (kept === null) return;
    /** Per task and field: what an act before stored or would have (two quick ones, one lost) */
    const passed = new Map<string, unknown[]>();
    /** Only these stay for the next start: the others may be undone or changed until then */
    const left: Act[] = [];
    let failed: unknown;
    for (const act of JSON.parse(kept) as Act[])
      try {
        await this.#redo(act, engine, passed);
      } catch (err) {
        failed ??= err;
        left.push(act);
      }
    setSealedItem(key, left.length ? JSON.stringify(left) : null);
    if (failed) throw failed;
  }

  async #redo(act: Act, engine: SyncEngine, passed: Map<string, unknown[]>) {
    const record = await engine.storage.get(act.id);
    if (act.op === 'new') {
      if (!record) await this.#addKept(act, engine);
      return;
    }
    const payload = record?.payload;
    if (payload?.type !== 'item') return;
    const now = payload.fields;
    // In the trash: only an Undo that brings it back.
    if (now.deletedAt && !(act.op === 'set' && 'deletedAt' in act.to)) return;
    if (act.op === 'trash') {
      await trashTree(engine, act.id);
      return;
    }
    if (act.op === 'done') {
      // Done already, or a repeating one that has moved on: stored after all.
      if (!now.completedAt && sameDay(now.start, act.start))
        await completeItem(engine, act.id, new Date(act.at));
      return;
    }
    if (act.op === 'set') {
      const changes: Fields = {};
      for (const [field, to] of Object.entries(act.to)) {
        const key = `${act.id} ${field}`;
        const before = [...(passed.get(key) ?? []), act.was[field]];
        passed.set(key, [...before, to]);
        // Changed since to something else (another device): that stays.
        const value = (now as Fields)[field] ?? null;
        if (!same(value, to) && before.some((b) => same(value, b))) changes[field] = to;
      }
      if (Object.keys(changes).length) await updateItem(engine, act.id, changes);
      return;
    }
    const { change, was } = act;
    const line = now.checklist?.[change.line!]?.fields;
    if (change.op === 'add' ? line : !line || line.deletedAt) return;
    // Edited since (another device): that text stays, as a title does.
    if (change.op === 'edit' && was !== undefined && line!.text !== was) return;
    if (change.op === 'tick' && !!line!.done === change.done) return;
    await changeChecklist(engine, act.id, change);
  }

  async #restoreKey(key: string, engine: SyncEngine) {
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
      if (payload?.type !== 'item') continue;
      const now = payload.fields[field] ?? '';
      const at = edits.findLastIndex((e) => e.to === now || e.from === now);
      // None matches: from the last text they were typed over on, not from a failed edit before it.
      const run = edits.findLastIndex((e, i) => i === 0 || e.from !== edits[i - 1]!.to);
      const left = edits.slice(at < 0 ? run : edits[at]!.to === now ? at + 1 : at);
      if (!left.length) continue;
      const from = left[0]!.from;
      const to = left.at(-1)!.to;
      const text = now === from ? to : field === 'body' ? mergeText(now, from, to) : now;
      if (text === now) continue;
      // Noted as what it's about to become: a start cut off here doesn't merge it in again.
      byField.set(of, [{ id, field, from: now, to: text }]);
      setSealedItem(key, JSON.stringify([...byField.values()].flat()));
      await updateItem(engine, id, { [field]: text });
    }
    setSealedItem(key, null);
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
