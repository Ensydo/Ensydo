import Dexie from 'dexie';
import {
  draftFate,
  drafts,
  letGoDraft,
  META_RESCUED,
  restoreDraft,
  type Draft,
  type DraftFate,
  type Rescued,
} from '@ensydo/kernel';
import { untrack } from 'svelte';
import { app } from '#lib/app.svelte.js';
import type { Missing } from '#lib/drafts.js';
import { feedback } from '#lib/feedback.svelte.js';
import { m } from '#lib/i18n.js';
import { plainTitle } from '#lib/links.js';
import { reportError } from '#lib/report.js';
import { DexieStorage, keysOf } from '#lib/storage.js';
import { revealTask } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/**
 * History's Drafts tab (W1W0v2AG): changes this device made to a task
 * that has nowhere to go any more (deleted for good, or moved to a list this user can't edit
 * meanwhile), kept by the sync engine (core's repo/drafts.ts) until the user restores them or lets
 * them go. Read from the engine's local meta as it changes (a sync keeping one, another tab).
 * A new one says so at once (a note with Show, which opens it here).
 */
export class Drafts {
  #kept = $state.raw<Rescued[]>([]);
  readonly #w!: Workspace;

  constructor(w: Workspace) {
    this.#w = w;
  }

  /**
   * Newest first. (None kept, as almost always: the records aren't read, so a data change doesn't
   * go through all of them here; QvUVQ7Jy.)
   */
  readonly list: Draft[] = $derived(
    this.#kept.length ? drafts(this.#kept, this.#w.data.records) : [],
  );

  /**
   * How long a new draft has to stay one before it's told: the engine keeps a moved task's
   * changes first and brings them over to the moved copy a moment later in the same sync
   * (repo/moved.ts), which is no draft.
   */
  static readonly TELL_AFTER_MS = 1500;

  /** What happened to a draft's task, as its list's history tells */
  fate = (d: Draft): DraftFate => draftFate(this.#w.data.records, d);

  /** A routine that was in no list (Only me) */
  own = (d: Draft) => d.spaceId === app.engine?.personalSpace;

  /**
   * What isn't here any more when nothing here says why (the core's `DraftFate.gone` and `lost`):
   * the list (deleted for good, left, or removed from it), or a routine out of a list that's
   * still here (deleted for good, or moved to one the user isn't in: the history tells of tasks
   * and lists only)
   */
  missing = (d: Draft, fate = this.fate(d)): Missing | undefined => {
    if (fate.how === 'moved' || fate.by || this.own(d)) return undefined;
    const { lists, archivedLists, trashedLists } = this.#w.data.view;
    if (![lists, archivedLists, trashedLists].some((ls) => ls.some((l) => l.id === d.spaceId)))
      return 'list';
    return d.type === 'habit' ? 'routine' : undefined;
  };

  init() {
    $effect(() => {
      const db = app.db;
      if (!db) return;
      const storage = new DexieStorage(db);
      let stopped = false;
      const read = async () => {
        try {
          const saved = await storage.getMeta(META_RESCUED);
          if (stopped) return;
          this.#kept = saved ? (JSON.parse(saved) as Rescued[]) : [];
          this.#read = true;
        } catch (err) {
          reportError('drafts', err);
        }
      };
      const changed = (parts: Record<string, unknown>) => {
        const part = parts[`idb://${db.name}/meta/`];
        if (!part) return;
        const keys = keysOf(part);
        if (!keys || keys.includes(META_RESCUED)) void read();
      };
      Dexie.on('storagemutated', changed);
      void read();
      return () => {
        stopped = true;
        Dexie.on('storagemutated').unsubscribe(changed);
        this.#kept = [];
        this.#read = false;
      };
    });

    // A draft new since the last look is told (those there on start were told before, or are
    // older than this device's app).
    let known: Set<string> | null = null;
    $effect(() => {
      const ids = this.list.map((d) => d.id);
      if (!this.#w.data.loaded || !this.#read) {
        known = null;
        return;
      }
      const fresh = known ? ids.filter((id) => !known!.has(id)) : [];
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not read reactively
      known = new Set(ids);
      // Not cancelled when the list changes meanwhile (every sync does): #tell looks again.
      if (fresh.length) setTimeout(() => untrack(() => this.#tell(fresh)), Drafts.TELL_AFTER_MS);
    });
  }

  /** Whether the kept records were read once since the database opened */
  #read = $state(false);

  /** A note for the newest of these drafts still here, with Show (only in a tab in sight) */
  #tell(ids: string[]) {
    if (document.visibilityState !== 'visible') return;
    // Its fate (moved, deleted) is in the history, read after the first screen (ZnGKmo13).
    if (!this.#w.data.complete) return void setTimeout(() => this.#tell(ids), Drafts.TELL_AFTER_MS);
    const d = this.list.find((x) => ids.includes(x.id));
    if (!d) return;
    const title = plainTitle(this.#title(d)) || m.untitled();
    const fate = this.fate(d);
    const missing = this.missing(d, fate);
    const text =
      fate.how === 'moved'
        ? m.drafts_kept_moved({ title })
        : missing === 'list'
          ? m.drafts_kept_gone({ title })
          : missing === 'routine'
            ? m.drafts_kept_lost({ title })
            : m.drafts_kept_deleted({ title });
    feedback.offer(text, { label: m.undo_show(), run: () => this.show(d.id) });
  }

  /** The task's title or the routine's name (a comment's: its task's) */
  #title(d: Draft) {
    if (d.type !== 'comment' || !d.item) return d.title;
    return this.#w.data.view.tasks.get(d.item)?.title ?? d.title;
  }

  /** History's Drafts tab, scrolled to this one, lit up */
  show = (id: string) => {
    const { nav } = this.#w;
    nav.fromOutside(() => {
      nav.show('drafts');
      revealTask(id, 0, true);
    });
  };

  /** Makes it a task or a routine again, in its list, the Inbox or Only me (restoreDraft) */
  restore = (d: Draft) => {
    const { data } = this.#w;
    const inbox = data.view.inbox?.id;
    if (!inbox) return;
    void data.edit(() => restoreDraft(data.engine(), d.id, inbox)).catch(() => {});
  };

  /** Gone from this device for good */
  letGo = (d: Draft) => {
    const { data } = this.#w;
    void data.edit(() => letGoDraft(data.engine(), d.id)).catch(() => {});
  };
}
