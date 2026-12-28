import {
  mergeTyped,
  randomUuid,
  updateItem,
  type ItemValues,
  type SyncEngine,
} from '@ensydo/kernel';
import { getSealedItem, setSealedItem } from './sealed-local';
import { onGoing } from './unsaved';

/**
 * Titles and descriptions whose write isn't done as the page goes away, kept for the next start
 * (en3EsuCf). `unsaved.ts` hands on what's typed on `pagehide`, but storing it takes several
 * turns (the edit queue, the kernel, IndexedDB), and a page reloaded or closed gets none: the
 * last words typed were lost. So what's still being written then goes to localStorage, which is
 * written in the same turn, sealed like the database (sealed-local.ts), and the next start of
 * the app writes it (`restore`). Gone again as soon as its write is done.
 */

type TextField = 'title' | 'body';
interface TextEdit {
  id: string;
  field: TextField;
  /** What this was typed over */
  from: string;
  to: string;
}

const PREFIX = 'ensydo:typed:';

function keysOf(db: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${PREFIX}${db}:`));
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

  #key = (db: string) => `${PREFIX}${db}:${(this.#page ??= randomUuid())}`;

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
  }

  /**
   * Notes a task's title or description being stored in `db` until `write` is done. One that
   * fails stays noted: a page going away can make it fail. `was`: the description it was typed
   * over, when the task has had another since.
   */
  note(
    db: string,
    task: { id: string; title: string; body: string },
    changes: Partial<ItemValues>,
    write: Promise<unknown>,
    was?: string,
  ) {
    const had = { title: task.title, body: was ?? task.body };
    const edits = (['title', 'body'] as const).flatMap((field): TextEdit[] => {
      const to = changes[field];
      return to === undefined ? [] : [{ id: task.id, field, from: had[field], to }];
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
   * there twice.
   */
  async restore(db: string, engine: SyncEngine): Promise<void> {
    let failed: unknown;
    for (const key of keysOf(db)) {
      if (key === this.#key(db)) continue;
      try {
        await this.#restoreKey(key, engine);
      } catch (err) {
        // Stays for the next start; the other pages' are written all the same.
        failed ??= err;
      }
    }
    if (failed) throw failed;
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
      // Not the ones stored after all, up to the last of them: a description's (merged with what
      // came in) is when making its change again changes nothing.
      const stored = edits.findLastIndex((e) =>
        field === 'body' ? mergeTyped(now, e.from, e.to) === now : e.to === now,
      );
      // None: from the last text they were typed over on, not from a failed edit before it.
      const run = edits.findLastIndex((e, i) => i === 0 || e.from !== edits[i - 1]!.to);
      const from = field === 'body' ? -1 : edits.findLastIndex((e) => e.from === now);
      const left = edits.slice(stored < 0 && from < 0 ? run : Math.max(stored + 1, from));
      if (!left.length) continue;
      const text =
        field === 'body'
          ? left.reduce((text, e) => mergeTyped(text, e.from, e.to), now)
          : now === left[0]!.from
            ? left.at(-1)!.to
            : now;
      if (text === now) continue;
      // Noted as what it's about to become: a start cut off here doesn't merge it in again.
      byField.set(of, [{ id, field, from: now, to: text }]);
      setSealedItem(key, JSON.stringify([...byField.values()].flat()));
      await updateItem(engine, id, { [field]: text });
    }
    setSealedItem(key, null);
  }

  /** The database is deleted (a logout): what's kept for it goes too. */
  forget(db: string) {
    this.#writing.delete(db);
    this.#kept.delete(db);
    for (const key of keysOf(db)) setSealedItem(key, null);
  }
}

export const keptEdits = new KeptEdits();
onGoing(() => keptEdits.keep());
