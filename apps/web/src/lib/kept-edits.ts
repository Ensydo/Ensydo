import {
  randomUuid,
  timeOf,
  type ChecklistChange,
  type ChecklistMode,
  type Due,
  type ItemValues,
  type SyncEngine,
  type updateChecklist,
} from '@ensydo/kernel';
import { setSealedItem } from './sealed-local';
import { onGoing, onShown } from './unsaved';

/**
 * Titles and descriptions whose write isn't done as the page goes away, kept for the next start
 * (en3EsuCf). `unsaved.ts` hands on what's typed on `pagehide`, but storing it takes several
 * turns (the edit queue, the kernel, IndexedDB), and a page reloaded or closed gets none: the
 * last words typed were lost. So what's still being written then goes to localStorage, which is
 * written in the same turn, sealed like the database (sealed-local.ts), and the next start of
 * the app writes it (`restore`, kept-restore.ts). Gone again as soon as its write is done.
 *
 * So are the ticks, new tasks, checklist lines, field changes, deletes and sent comments still
 * under way (`Act`, wfgdxuBA): a tick is stored only after its pause (the box shows it for ~0.3 s
 * before the row moves), so one made right before closing the tab was lost although it had been
 * seen. And a new task or a comment being written (`TypedDraft`).
 */

type TextField = 'title' | 'body';
export interface TextEdit {
  id: string;
  field: TextField;
  /** What this was typed over */
  from: string;
  to: string;
  /** What the task then had, when that's not `to`: a description merged with what came in */
  made?: string;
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
export type Left = [field: string, value?: unknown];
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
  /** Its notes made a checklist, or its checklist notes */
  | { id: string; op: 'mode'; mode: ChecklistMode }
  /** Fields but the text ones */
  | { id: string; op: 'set'; to: Fields }
  /** Put in the trash, with its subtasks */
  | { id: string; op: 'trash' }
  /** A comment sent to it, under the ID it shows with */
  | { id: string; op: 'comment'; comment: SentComment }
  /**
   * An edit of comment `comment.id` saved, typed over `was`. `draft`: the row of `drafts` it was
   * kept in as it was written (comment-drafts.ts), gone once it's stored
   */
  | {
      id: string;
      op: 'comment-edit';
      comment: { id: string; was: string; body: string; editedAt: string };
      draft: string;
    };
export interface SentComment {
  id: string;
  body: string;
  author: string;
  createdAt: string;
}
/** What's being written and not added or sent yet, a row of the database's `drafts`; null: emptied */
export interface TypedDraft {
  key: string;
  draft: unknown;
  at: number;
  /** It has files: those saved with it, only its text could be kept */
  files?: boolean;
}
type NewValues = Partial<ItemValues> & { title: string };
type NewLines = Parameters<typeof updateChecklist>[2];
export type Fields = Record<string, unknown>;
type Drafted = [from: number, to: number];
/** What new tasks were saved as while they were written, between two times (kept-draft.svelte.ts) */
export interface SavedDrafts {
  hasFiles(from: number, to: number): Promise<boolean>;
  drop(from: number, to: number): Promise<unknown>;
  /** Saves one that was still being written as the page went away, unless there's a newer one */
  put(typed: TypedDraft): Promise<unknown>;
}
export type Stamps = Record<string, string>;
type LineChange = Extract<ChecklistChange, { op: 'add' | 'edit' | 'tick' }>;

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
export function leaves(act: Act): Left[] {
  if (act.op === 'set') return Object.entries(act.to);
  if (act.op === 'new') return Object.entries(act.values);
  if (act.op === 'done') return TICKED;
  if (act.op === 'trash') return [['deletedAt']];
  if (act.op === 'mode') return [['checklistMode', act.mode.on], ['checklist']];
  if (act.op === 'comment' || act.op === 'comment-edit') return [];
  const { change } = act;
  return change.op === 'tick'
    ? [[`done ${change.line!}`]]
    : [[`line ${change.line!}`, change.text]];
}

export const PREFIX = 'ensydo:typed:';
export const ACTS = 'ensydo:acted:';
export const DRAFTS = 'ensydo:drafted:';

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
  /** Drafts being written, by database and key: only the newest of each matters */
  readonly #drafting = new Map<string, Map<string, TypedDraft>>();
  /** Databases with some in localStorage now */
  readonly #keptDrafts = new Set<string>();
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

  #keepDrafts(db: string) {
    const drafts = this.#drafting.get(db);
    if (drafts?.size) {
      setSealedItem(this.#key(db, DRAFTS), JSON.stringify([...drafts.values()]));
      this.#keptDrafts.add(db);
    } else if (this.#keptDrafts.delete(db)) setSealedItem(this.#key(db, DRAFTS), null);
  }

  /**
   * Notes a new task or comment being saved as it's written, until `write` is done; one that fails
   * stays noted, as text does (`note`). `typed` without a draft: it was emptied, or sent.
   */
  noteDraft(db: string, typed: TypedDraft, write: Promise<unknown>) {
    const all = this.#drafting.get(db) ?? new Map<string, TypedDraft>();
    this.#drafting.set(db, all.set(typed.key, typed));
    write.then(
      () => {
        if (all.get(typed.key) === typed) this.letDraftGo(db, typed.key);
      },
      () => {},
    );
  }

  /** What was noted as `key` is done with (`noteDraft`) */
  letDraftGo(db: string, key: string) {
    this.#drafting.get(db)?.delete(key);
    if (this.#keptDrafts.has(db)) this.#keepDrafts(db);
  }

  /** Hidden, or closing: what fails now may only fail for that */
  #away = false;

  /** The page goes away: keeps what's still being written. */
  keep() {
    this.#away = true;
    for (const db of this.#drafting.keys()) this.#keepDrafts(db);
    for (const db of this.#writing.keys()) this.#keep(db);
    for (const db of this.#acting.keys()) this.#keepActs(db);
  }

  /**
   * The page is looked at again. What failed meanwhile isn't kept any longer: the screen says so (a
   * comment has its text back in the field), and the next start mustn't do it as well.
   */
  shown() {
    this.#away = false;
    for (const db of [...this.#keptActs.keys()]) this.#keepActs(db);
  }

  /**
   * Notes what's being done in `db` until `write` is done. One that fails is let go
   * (the screen says so and shows what's stored), but stays kept while the page is going away
   * (`shown`): that can make it fail.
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
      () => {
        all.delete(act);
        if (!this.#away && this.#keptActs.has(db)) this.#keepActs(db);
      },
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
   * fails stays noted: a page going away can make it fail. `typed`: the description it was typed
   * over, and what the task shows with it, when it has had another since. Returns as `noteAct`.
   */
  note(
    db: string,
    task: { id: string; title: string; body: string },
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
    typed?: { was: string; made: string },
  ): () => boolean {
    const had = { title: task.title, body: typed?.was ?? task.body };
    const made = { title: undefined, body: typed?.made };
    const edits = (['title', 'body'] as const).flatMap((field): TextEdit[] => {
      const to = changes[field];
      return to === undefined
        ? []
        : [{ id: task.id, field, from: had[field], to, made: made[field] }];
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
    const keys = () =>
      [DRAFTS, ACTS, PREFIX].flatMap((p) =>
        keysOf(db, p).filter((key) => key !== this.#key(db, p)),
      );
    if (!keys().length) return;
    // (Rarely anything: its code isn't in what every start loads.)
    const { restoreKept } = await import('./kept-restore');
    const all = () => restoreKept(keys(), engine, drafts);
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) return all();
    await locks.request(`ensydo:kept:${db}`, { ifAvailable: true }, (lock) =>
      lock ? all() : undefined,
    );
  }

  /** Whether anything is kept for this database. */
  has = (db: string) => [DRAFTS, ACTS, PREFIX].some((p) => keysOf(db, p).length > 0);

  /** How many pages have changes kept for `db`, stored nowhere else (drafts left out). */
  left = (db: string) => [ACTS, PREFIX].flatMap((p) => keysOf(db, p)).length;

  /** The database is deleted (a logout): what's kept for it goes too. */
  forget(db: string) {
    this.#writing.delete(db);
    this.#kept.delete(db);
    this.#acting.delete(db);
    this.#keptActs.delete(db);
    this.#drafting.delete(db);
    this.#keptDrafts.delete(db);
    for (const key of [DRAFTS, ACTS, PREFIX].flatMap((p) => keysOf(db, p)))
      setSealedItem(key, null);
  }
}

export const keptEdits = new KeptEdits();
onGoing(() => keptEdits.keep());
onShown(() => keptEdits.shown());
