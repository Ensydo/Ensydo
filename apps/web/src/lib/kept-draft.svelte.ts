import type { ChecklistValues, Due, RepeatRule } from '@ensydo/kernel';
import { app } from './app.svelte';
import { keptEdits, type SavedDrafts } from './kept-edits';
import { saving } from './saving';
import type { StoredDraft, EnsydoDb } from './storage';
import { sealed } from './sealed-store';
import { writing } from './write-gate';

/** What a new task holds as written (NewTaskDraft), its place left out: that's the next one's. */
export type DraftContents = {
  title: string;
  body: string;
  /** The list it was written for: its assignee only holds there */
  listId: string;
  start: Due | null;
  reminders: number[];
  repeat: RepeatRule | null;
  deadline: Due | null;
  deadlineReminders: number[];
  someday: boolean;
  duration: number | null;
  evening: boolean;
  tags: string[];
  assignee: string | null;
  checklistMode: boolean;
  completedAt: string | null;
  /** The date's from the date button, not the title */
  picked: boolean;
  /** Words of the title clicked to stay text (lower case); missing in drafts kept before */
  ignored?: string[];
  /** Picked with the flag, not "!high" in the title */
  pickedPriority: number | null;
  lines: Record<string, ChecklistValues>;
};

export type KeptDraft = { contents: DraftContents; files: File[]; at: number };

/**
 * A new task moved on to another card as it's being written (into the side panel and back): all
 * of it, where it goes and whether it started from a kept one too.
 */
export type DraftHandoff = {
  contents: DraftContents;
  files: File[];
  kind: 'task' | 'note';
  section: string | null;
  restored: boolean;
  /** Restored and not changed since: its chip still shows */
  untouched: boolean;
};

const KEY = 'new';
/**
 * Its files, in a row of their own: written only when they change, not again with every word
 * typed (`save`). Older ones are in KEY's row.
 */
const FILES = 'new:files';
/** A drawing in the editor, in a row of its own: it changes often, the other files don't. */
const DRAWING = 'new:drawing';

/** Whether there's anything in it worth keeping: text or files. */
export const hasContent = (c: Pick<DraftContents, 'title' | 'body' | 'lines'>, files: File[]) =>
  !!c.title.trim() ||
  !!c.body.trim() ||
  files.length > 0 ||
  Object.values(c.lines).some((l) => !l.deletedAt && l.text.trim());

/**
 * The new task last given up before it was added (Escape, the card or sheet closed without a
 * title): kept on this device, in the local database like the tasks themselves, so the next new
 * task, wherever it's started, begins with it. Gone once that one is added or thrown away.
 *
 * A new task being written is saved there too as it changes (`save`), so a reload for an update
 * or the app being killed in the background doesn't lose it: after one, it's the one kept
 * (GtVBqv8a). Once it's added or thrown away, the database holds what's kept again (`release`).
 */
class KeptDrafts {
  /** What's kept, once read from this user's database */
  value = $state.raw<KeptDraft | null>(null);
  #db: EnsydoDb | null = null;
  #loading: Promise<void> | null = null;
  /** The files FILES holds, as last written (null: not known), so the same ones aren't again */
  #stored: File[] | null = null;
  /** Writes made, so a read that started before one doesn't take its files for the stored ones */
  #writes = 0;
  /** The last write: the next goes after it */
  #queue: Promise<unknown> = Promise.resolve();

  /** Reads what this user's database keeps (once per database). */
  load(): Promise<void> {
    const db = app.db;
    if (!db) return Promise.resolve();
    if (db === this.#db && this.#loading) return this.#loading;
    this.#db = db;
    this.value = null;
    this.#stored = null;
    const writes = this.#writes;
    this.#loading = (async () => {
      const [row, filesRow, drawingRow] = await Promise.all([
        sealed(db)
          .drafts.get(KEY)
          .catch(() => undefined),
        sealed(db)
          .drafts.get(FILES)
          .catch(() => undefined),
        sealed(db)
          .drafts.get(DRAWING)
          .catch(() => undefined),
      ]);
      // Kept meanwhile (here, before the read finished): that's newer.
      if (!row || this.#db !== db || this.value) return;
      // Kept in an older version, the start date is `due` (docs/decisions.md).
      const { due, ...draft } = row.draft as DraftContents & { due?: DraftContents['start'] };
      const picked = (rows: StoredDraft['files']) =>
        rows.map((f) => new File([f.data], f.name, { type: f.type, lastModified: f.lastModified }));
      const files = picked((filesRow ?? row).files);
      if (this.#writes === writes) this.#stored = filesRow ? files : [];
      this.value = {
        contents: { ...draft, start: draft.start !== undefined ? draft.start : (due ?? null) },
        files: [...files, ...picked(drawingRow?.files ?? [])],
        at: row.at,
      };
    })();
    return this.#loading;
  }

  /**
   * Keeps what's written (`at`: when); without text or files, keeps nothing (and drops what was
   * kept).
   */
  keep(contents: DraftContents, files: File[], at = Date.now()): KeptDraft | null {
    if (!hasContent(contents, files)) {
      this.forget();
      return null;
    }
    const kept = { contents, files, at };
    this.value = kept;
    void this.#write(kept);
    return kept;
  }

  /** Drops what's kept (it was added, thrown away, or the user started empty). */
  forget() {
    this.value = null;
    void this.#write(null);
  }

  /**
   * Saves a new task as it's being written, without giving it up: `value` stays (it's for new
   * tasks started meanwhile), only the database holds this one, so the next start begins with it.
   * Without text or files, the database holds what's kept again. `drawing`: one still in the
   * editor, which comes back as the last file.
   */
  save(contents: DraftContents, files: File[], drawing: File | null = null): Promise<void> {
    if (!drawing && !hasContent(contents, files)) return this.#write(this.value);
    return this.#write({ contents, files, at: Date.now() }, drawing);
  }

  /** The new task being written was added or thrown away: the database holds what's kept again. */
  release(): Promise<void> {
    return this.#write(this.value);
  }

  /** Before anything is read: what's saved in `db`, by when it was saved (kept-edits.ts) */
  savedIn(db: EnsydoDb): SavedDrafts {
    const within = async (from: number, to: number) => {
      const row = await sealed(db).drafts.get(KEY);
      return row && row.at >= from && row.at <= to ? row : null;
    };
    return {
      hasFiles: async (from, to) => {
        const row = await within(from, to);
        return (
          !!row &&
          (row.files.length > 0 || (await db.drafts.bulkGet([FILES, DRAWING])).some(Boolean))
        );
      },
      drop: async (from, to) => {
        if (await within(from, to)) await db.drafts.bulkDelete([KEY, FILES, DRAWING]);
      },
      put: async ({ key, draft, at, files }) => {
        const row = await sealed(db).drafts.get(key);
        if (row && row.at > at) return;
        if (draft === null) await sealed(db).drafts.delete(key);
        else await sealed(db).drafts.put({ key, draft, files: (files && row?.files) || [], at });
        // Without files of its own, those there are another one's.
        if (key === KEY && !files) await db.drafts.bulkDelete([FILES, DRAWING]);
      },
    };
  }

  /** Once every write made so far is in the database (or failed) */
  written(): Promise<void> {
    return this.#queue.then(() => undefined);
  }

  /** Puts a draft (or none) in the database; writes go in the order they're made. */
  #write(d: KeptDraft | null, drawing: File | null = null): Promise<void> {
    const db = this.#db ?? app.db;
    if (!db) return Promise.resolve();
    this.#writes++;
    const files = d?.files ?? [];
    const stored = this.#stored;
    const sameFiles =
      !!stored && stored.length === files.length && stored.every((f, i) => f === files[i]);
    this.#stored = files;
    const rows: StoredDraft[] = d
      ? [
          { key: KEY, draft: d.contents, files: [], at: d.at },
          ...(sameFiles || !files.length
            ? []
            : [{ key: FILES, draft: null, files: files.map(storedFile), at: d.at }]),
          ...(drawing
            ? [{ key: DRAWING, draft: null, files: [storedFile(drawing)], at: d.at }]
            : []),
        ]
      : [];
    const gone = [
      ...(d ? [] : [KEY]),
      ...(d && (sameFiles || files.length) ? [] : [FILES]),
      ...(drawing ? [] : [DRAWING]),
    ];
    // Sealed first (its files read into bytes), then written together. Sealing takes its own
    // time: each write waits for the one before, or a later delete could land before an earlier
    // put and bring a dropped draft back.
    const sealing = sealed(db).drafts.seal(rows);
    const write = this.#queue.then(() =>
      sealing.then((stored) =>
        writing(db, () =>
          db.transaction('rw', db.drafts, async () => {
            if (stored.length) await db.drafts.bulkPut(stored as StoredDraft[]);
            if (gone.length) await db.drafts.bulkDelete(gone);
          }),
        ),
      ),
    );
    this.#queue = write.catch(() => {});
    // (Added or thrown away: what was saved of it is dropped with that, kept-restore.ts.)
    // (Closed: logged out, with a card still open. Nothing of it stays.)
    if (d && !db.hasBeenClosed())
      keptEdits.noteDraft(
        db.name,
        { key: KEY, draft: d.contents, at: d.at, files: files.length > 0 || !!drawing },
        write,
      );
    else keptEdits.letDraftGo(db.name, KEY);
    return saving(write).then(
      () => undefined,
      // A full disk or a private window: it's kept until the page goes (and the files are
      // written again next time).
      () => {
        this.#stored = null;
      },
    );
  }
}

const storedFile = (f: File) => ({
  name: f.name,
  type: f.type,
  lastModified: f.lastModified,
  data: f,
});

export const keptDrafts = new KeptDrafts();
