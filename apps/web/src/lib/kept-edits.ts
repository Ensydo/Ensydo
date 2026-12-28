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
  /** What the task then had, when that's not `to`: a description merged with what came in */
  made?: string;
}

const PREFIX = 'ensydo:typed:';

function keysOf(db: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${PREFIX}${db}:`));
  } catch {
    return [];
  }
}

/** The newest title typed over the one the task has `now` (or after one it has), or that */
function titleOf(now: string, edits: TextEdit[]): string {
  const at = edits.findLastIndex((e) => e.to === now || e.from === now);
  return at < 0 ? now : edits.at(-1)!.to;
}

/** How many lines two texts don't share, in their order */
function apart(a: string, b: string): number {
  const [x, y] = [a.split('\n'), b.split('\n')];
  let row = new Array<number>(y.length + 1).fill(0);
  for (const line of x) {
    const next = [0];
    for (const [i, other] of y.entries())
      next.push(line === other ? row[i]! + 1 : Math.max(row[i + 1]!, next[i]!));
    row = next;
  }
  return x.length + y.length - 2 * row.at(-1)!;
}

/** What `edits` of a description make of the one the task has `now`, some of them stored maybe */
function descriptionOf(now: string, edits: TextEdit[]): string {
  const at = edits.findLastIndex((e) => e.to === now || e.made === now);
  // From the last text they were typed over on, not from a failed edit before it.
  const run = edits.findLastIndex(
    (e, i) => i === 0 || ![edits[i - 1]!.to, edits[i - 1]!.made].includes(e.from),
  );
  // One text typed on, save after save, is one change; another once the field had been left.
  const typed: { from: string; to: string[] }[] = [];
  for (const [i, e] of edits.slice(at < 0 ? run : at + 1).entries()) {
    const last = typed.at(-1);
    if (i && last?.to.at(-1) === e.from) last.to.push(e.to);
    else typed.push({ from: e.from, to: [e.to] });
  }
  if (!typed.length) return now;
  // The newest that's stored: making its change again changes nothing, and what's there now is
  // nearer to it than to the others. One typed after another also needs what that one did: what
  // was added since the first is there, and what was taken out isn't.
  const first = typed[0]!.from;
  const lines = (text: string) => new Set(text.split('\n'));
  const [had, there] = [lines(first), lines(now)];
  let stored = { at: 0, text: first, away: apart(first, now) };
  for (const [at, { from, to }] of typed.entries())
    for (const text of to) {
      const away = apart(text, now);
      // As near as the first text says nothing: then all of it is made again.
      if (away > stored.away || (away === stored.away && stored.text === first)) continue;
      if (mergeTyped(now, from, text) !== now) continue;
      const has = lines(text);
      const did =
        [...has].every((l) => had.has(l) || there.has(l)) &&
        [...had].every((l) => has.has(l) || !there.has(l));
      if (!at || did) stored = { at, text, away };
    }
  return typed
    .slice(stored.at)
    .reduce((text, { from, to }, i) => mergeTyped(text, i ? from : stored.text, to.at(-1)!), now);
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
      const text = field === 'body' ? descriptionOf(now, edits) : titleOf(now, edits);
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
