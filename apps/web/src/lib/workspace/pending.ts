import {
  changedId,
  sameShown,
  withShownFields,
  type LocalRecord,
  type ShownChange,
} from '@ensydo/kernel';

/** An edit's changes, shown from the moment it's asked for until a read has what it stored */
export interface PendingEdit {
  readonly changes: readonly ShownChange[];
  /** When it was written or failed (`PendingChanges.settle`'s count); null while it's under way */
  settled: number | null;
}

/** What a read or an edit hands the view builder */
export interface ForBuilder {
  changed: LocalRecord[];
  removed: string[];
}

/**
 * Local edits shown before they're stored (gMAtEoIl): what the screens show is what's stored with
 * the changes of every edit under way on top, in the order they were asked for. An edit's changes
 * go once a read that began after it was written (or failed) has the stored records: from then on
 * the stored ones show, which are the same, or after a failed write what was there before.
 *
 * Kept by workspace/data (LocalData), which hands what comes out of here to core's ViewBuilder;
 * `data.records` stays what's stored.
 */
export class PendingChanges {
  readonly #edits: PendingEdit[] = [];
  /** One more with every edit settled */
  #settles = 0;
  /**
   * The records handed to the builder that aren't what's stored (with changes on top, or made by
   * an edit), by ID: what the screens show of them now.
   */
  readonly #shown = new Map<string, LocalRecord>();
  /**
   * Records an edit under way changes whose copy is stored already, by the old record's ID: the
   * copy's ID. A move stores its copy (under a new ID, naming the old one in `formerIds`) before it
   * copies the files over the network and purges the old record, while the old one shows moved:
   * the copy read meanwhile showed beside it, the task twice in the list it went to (UKCrFhhR).
   * Its copy there, the old one shows as gone.
   */
  readonly #copies = new Map<string, string>();

  /** `me`: the user's personal space ID (who assigned, who completed), as the writes take it */
  constructor(private readonly me: () => string) {}

  /** No edit's changes are shown (none under way, or all are back) */
  get empty(): boolean {
    return !this.#edits.length && !this.#shown.size;
  }

  /** The count a read takes as it begins: edits settled up to it are in what it reads */
  get mark(): number {
    return this.#settles;
  }

  /**
   * An edit asked for: its changes on top of what's stored (`stored`, by ID), and what the
   * builder gets for that.
   */
  add(
    changes: readonly ShownChange[],
    stored: ReadonlyMap<string, LocalRecord>,
  ): { edit: PendingEdit; show: ForBuilder } {
    const edit: PendingEdit = { changes, settled: null };
    this.#edits.push(edit);
    try {
      const ids = new Set(changes.map(changedId));
      return { edit, show: this.#forIds(ids, stored, new Set()) };
    } catch (err) {
      this.cancel(edit);
      throw err;
    }
  }

  /** Not shown after all (working it out failed): its changes go, nothing else changes */
  cancel(edit: PendingEdit) {
    const i = this.#edits.indexOf(edit);
    if (i >= 0) this.#edits.splice(i, 1);
    this.#pruneCopies();
  }

  /**
   * Every edit's changes gone (working them out failed): the caller reads everything again, so
   * what's stored shows. The edits are written all the same.
   */
  reset() {
    this.#edits.length = 0;
    this.#shown.clear();
    this.#copies.clear();
  }

  /** What edits under way change, by kind and record type only (for a report) */
  kinds(changes: readonly ShownChange[] = this.#edits.flatMap((e) => e.changes)): string[] {
    return [
      ...new Set(
        changes.map((c) =>
          'gone' in c
            ? 'gone'
            : 'record' in c
              ? `new ${c.record.payload?.type ?? '?'}`
              : typeof c.fields === 'function'
                ? 'worked out'
                : 'fields',
        ),
      ),
    ];
  }

  /** Its write is done (stored, or failed): the IDs a read must have again for its changes to go */
  settle(edit: PendingEdit): string[] {
    if (edit.settled === null) edit.settled = ++this.#settles;
    return edit.changes.map(changedId);
  }

  /**
   * A read's changes (`changed`, `removed`: what it found stored; `stored`: every record as
   * stored now) with the changes under way on top, for a read that began at `mark`. Records
   * whose changes went with this read, and that are stored as they showed, aren't handed on
   * again: what's on screen stays as it is.
   */
  read(got: ForBuilder, stored: ReadonlyMap<string, LocalRecord>, mark: number): ForBuilder {
    if (this.empty) return got;
    const back = this.#drop(mark);
    const ids = new Set([...got.changed.map((r) => r.id), ...got.removed, ...back]);
    // Copies that came or went: what edits under way touch shows again as it is now (the records
    // copied, and the subtasks shown under them).
    const touched = this.#touched();
    let copies = false;
    for (const r of got.changed)
      for (const old of formerIds(r))
        if (touched.has(old) && old !== r.id && this.#copies.get(old) !== r.id) {
          this.#copies.set(old, r.id);
          copies = true;
        }
    for (const id of got.removed)
      for (const [old, copy] of this.#copies)
        if (copy === id) {
          this.#copies.delete(old);
          copies = true;
        }
    if (copies) for (const id of touched) ids.add(id);
    return this.#forIds(ids, stored, back);
  }

  /** Every stored record (a whole read), with the changes under way on top */
  all(stored: ReadonlyMap<string, LocalRecord>, mark: number): LocalRecord[] {
    if (this.empty) return [...stored.values()];
    this.#drop(mark);
    this.#shown.clear();
    this.#copies.clear();
    const touched = this.#touched();
    for (const rec of stored.values())
      for (const old of formerIds(rec))
        if (touched.has(old) && old !== rec.id) this.#copies.set(old, rec.id);
    const out: LocalRecord[] = [];
    for (const rec of stored.values()) {
      if (!touched.has(rec.id)) {
        out.push(rec);
        continue;
      }
      const shown = this.#over(rec.id, rec);
      if (!shown) continue;
      if (shown !== rec) this.#shown.set(rec.id, shown);
      out.push(shown);
    }
    for (const id of touched)
      if (!stored.has(id)) {
        const made = this.#over(id, undefined);
        if (made) {
          this.#shown.set(id, made);
          out.push(made);
        }
      }
    return out;
  }

  /** Edits settled before `mark` (a read began then, so it has what they stored): gone; their IDs */
  #drop(mark: number): Set<string> {
    const back = new Set<string>();
    for (let i = this.#edits.length - 1; i >= 0; i--) {
      const e = this.#edits[i]!;
      if (e.settled !== null && e.settled <= mark) {
        for (const c of e.changes) back.add(changedId(c));
        this.#edits.splice(i, 1);
      }
    }
    if (back.size) this.#pruneCopies();
    return back;
  }

  /** Copies of records no edit under way touches any more: forgotten */
  #pruneCopies() {
    if (!this.#copies.size) return;
    const touched = this.#touched();
    for (const old of this.#copies.keys()) if (!touched.has(old)) this.#copies.delete(old);
  }

  /** IDs that edits under way change */
  #touched(): Set<string> {
    const ids = new Set<string>();
    for (const e of this.#edits) for (const c of e.changes) ids.add(changedId(c));
    return ids;
  }

  /** What the builder gets for these IDs; `back`: their changes went just now */
  #forIds(
    ids: Set<string>,
    stored: ReadonlyMap<string, LocalRecord>,
    back: Set<string>,
  ): ForBuilder {
    const touched = this.#touched();
    const changed: LocalRecord[] = [];
    const removed: string[] = [];
    for (const id of ids) {
      const rec = stored.get(id);
      const before = this.#shown.get(id);
      const shown = touched.has(id) ? this.#over(id, rec) : rec;
      if (shown && shown !== rec) this.#shown.set(id, shown);
      else this.#shown.delete(id);
      // Stored as it showed (its edit's read-back): the builder keeps what it has.
      if (back.has(id) && before && sameShown(before, shown)) continue;
      if (shown) changed.push(shown);
      // (The builder passes over one it doesn't have.)
      else removed.push(id);
    }
    return { changed, removed };
  }

  /** The record `id` with every edit's changes on top of `rec` (as stored), in order; undefined: gone */
  #over(id: string, rec: LocalRecord | undefined): LocalRecord | undefined {
    if (this.#copies.has(id)) return undefined;
    let out = rec;
    for (const e of this.#edits)
      for (const c of e.changes) {
        if (changedId(c) !== id) continue;
        if ('gone' in c) out = undefined;
        // Stored already (written, not read back yet): as stored, the later changes on top.
        else if ('record' in c) out = rec ?? c.record;
        else if (out) out = withShownFields(out, c, this.me());
      }
    // A subtask moved along whose parent's copy is here: under the copy (its old parent shows
    // as gone), not on its own until its own copy comes.
    const parent = out?.payload?.type === 'item' ? out.payload.fields.parent : null;
    const copy = parent ? this.#copies.get(parent) : undefined;
    if (out && copy) out = withParent(out, copy);
    return out;
  }
}

/** The records a move made `rec` from (an item's `formerIds`) */
const formerIds = (rec: LocalRecord): readonly string[] =>
  rec.payload?.type === 'item' ? (rec.payload.fields.formerIds ?? []) : [];

/** `rec` (an item) under another parent */
const withParent = (rec: LocalRecord, parent: string): LocalRecord => {
  const p = rec.payload as Extract<LocalRecord['payload'], { type: 'item' }>;
  return { ...rec, payload: { ...p, fields: { ...p.fields, parent } } };
};
