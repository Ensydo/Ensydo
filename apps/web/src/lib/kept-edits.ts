import { randomUuid, type ItemValues, type SyncEngine } from '@ensydo/kernel';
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
 * So are a comment just sent (`SentAct`) and what's written of one (`TypedDraft`), wfgdxuBA.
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

/** A comment sent to task `id`, under the ID it shows with */
export interface SentAct {
  id: string;
  op: 'comment';
  comment: { id: string; body: string; author: string; createdAt: string };
}
/** A row of the database's `drafts`, being saved; null: emptied, or sent */
export interface TypedDraft {
  key: string;
  draft: string | null;
  at: number;
}

const PREFIX = 'ensydo:typed:';
const ACTS = 'ensydo:acted:';
const DRAFTS = 'ensydo:drafted:';

function keysOf(db: string, prefix = PREFIX): string[] {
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
  /** Comments being stored, by database */
  readonly #sending = new Map<string, Set<SentAct>>();
  /** Drafts being saved, by database and key: only the newest of each matters */
  readonly #drafting = new Map<string, Map<string, TypedDraft>>();

  #key = (db: string, prefix = PREFIX) => `${prefix}${db}:${(this.#page ??= randomUuid())}`;

  /** Those that are done go from what's kept; `add`: the page goes, so the others go there. */
  #keepNoted(db: string, prefix: string, noted: Iterable<unknown> = [], add = false) {
    const key = this.#key(db, prefix);
    if (!add && !keysOf(db, prefix).includes(key)) return;
    const all = [...noted];
    setSealedItem(key, all.length ? JSON.stringify(all) : null);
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
    for (const [db, drafts] of this.#drafting)
      this.#keepNoted(db, DRAFTS, drafts.values(), drafts.size > 0);
    for (const [db, sent] of this.#sending) this.#keepNoted(db, ACTS, sent, sent.size > 0);
    for (const db of this.#writing.keys()) this.#keep(db);
  }

  /**
   * The page is looked at again. Comments it kept meanwhile go: one that failed has its text back in
   * the field, and mustn't be posted by the next start as well. (Those not done yet are kept again
   * as the page goes.)
   */
  shown() {
    for (const db of this.#sending.keys()) this.#keepNoted(db, ACTS);
  }

  /**
   * Notes a comment being stored in `db` until `write` is done. One that fails is let go (its text
   * is back in the field), but stays kept if the page is going away: that can make it fail.
   */
  noteSent(db: string, sent: SentAct, write: Promise<unknown>) {
    const all = this.#sending.get(db) ?? new Set();
    this.#sending.set(db, all.add(sent));
    write.then(
      () => {
        all.delete(sent);
        this.#keepNoted(db, ACTS, all);
      },
      () => all.delete(sent),
    );
  }

  /** Notes a draft being saved in `db` until `write` is done; one that fails stays noted. */
  noteDraft(db: string, typed: TypedDraft, write: Promise<unknown>) {
    const all = this.#drafting.get(db) ?? new Map<string, TypedDraft>();
    this.#drafting.set(db, all.set(typed.key, typed));
    write.then(
      () => {
        if (all.get(typed.key) !== typed) return;
        all.delete(typed.key);
        this.#keepNoted(db, DRAFTS, all.values());
      },
      () => {},
    );
  }

  /**
   * Notes a task's title or description being stored in `db` until `write` is done. One that
   * fails stays noted: a page going away can make it fail. `typed`: the description it was typed
   * over, and what the task shows with it, when it has had another since.
   */
  note(
    db: string,
    task: { id: string; title: string; body: string },
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
    typed?: { was: string; made: string },
  ) {
    const had = { title: task.title, body: typed?.was ?? task.body };
    const made = { title: undefined, body: typed?.made };
    const edits = (['title', 'body'] as const).flatMap((field): TextEdit[] => {
      const to = changes[field];
      return to === undefined
        ? []
        : [{ id: task.id, field, from: had[field], to, made: made[field] }];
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

  /**
   * Writes what a page that went away hadn't stored in `db` (at a start, before anything shows).
   * A title changed since stays as it is; a description is merged with what it is now, as one
   * typed while another came in is (edit-buffer). Edits stored after all (the page went away
   * between its write and clearing them here) are left out: merged again, their text would be
   * there twice. A sent comment is added unless it's there; `putDraft` saves a draft.
   */
  async restore(
    db: string,
    engine: SyncEngine,
    putDraft?: (typed: TypedDraft) => Promise<unknown>,
  ): Promise<void> {
    const keys = (prefix: string) => keysOf(db, prefix).filter((k) => k !== this.#key(db, prefix));
    const [drafts, sent, typed] = [keys(DRAFTS), keys(ACTS), keys(PREFIX)];
    if (!drafts.length && !sent.length && !typed.length) return;
    // (Rarely anything: its code isn't in what every start loads.)
    const { restoreKept } = await import('./kept-restore');
    await restoreKept({ drafts, sent, typed }, engine, putDraft);
  }

  /** The database is deleted (a logout): what's kept for it goes too. */
  forget(db: string) {
    this.#writing.delete(db);
    this.#kept.delete(db);
    this.#sending.delete(db);
    this.#drafting.delete(db);
    for (const key of [DRAFTS, ACTS, PREFIX].flatMap((p) => keysOf(db, p)))
      setSealedItem(key, null);
  }
}

export const keptEdits = new KeptEdits();
onGoing(() => keptEdits.keep());
onShown(() => keptEdits.shown());
