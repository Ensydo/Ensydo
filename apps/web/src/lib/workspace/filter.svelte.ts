import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { fold, fuzzyMatcher } from '#lib/fuzzy.js';
import { chromeChanging } from '#lib/chrome-motion.svelte.js';
import { markGroupFold } from '#lib/motion.svelte.js';
import {
  NOBODY,
  assigneeMatches,
  hasTagWithin,
  matchesTagFilter,
  type AssigneePick,
} from '@ensydo/kernel';
import { app } from '#lib/app.svelte.js';
import { tagKey, type Task } from '#lib/tasks.js';
import { inIdlePieces } from '#lib/search-warm.js';
import type { Workspace } from './workspace.svelte.js';

/** Tasks' text as the filter compares it, kept while the task object is the same */
const folded = new WeakMap<Task, { title: string; rest: string[] }>();
const foldedOf = (t: Task) => {
  let f = folded.get(t);
  if (!f) folded.set(t, (f = { title: fold(t.title), rest: [t.body, ...t.tags].map(fold) }));
  return f;
};

/** From this many tasks on, matching waits for a pause in typing */
const MANY_TASKS = 5000;

/** What a list holds, as the filter bar's Types tells them apart */
export type ItemKind = 'task' | 'note' | 'habit';
export const ITEM_KINDS: readonly ItemKind[] = ['task', 'note', 'habit'];
const DEBOUNCE_MS = 150;

/**
 * The page filter (F): narrows the view shown to the tasks matching what's typed, as you type.
 * Tag chips (the bar above the tasks) narrow it further: a task needs every chosen tag, a parent
 * tag matching its children; the people chosen there (Assigned to) take the tasks assigned to any
 * of them, or leave out those assigned to the people left out (`none`: nobody). Types (a list
 * holding more than one: EyelGWYA) hides tasks, notes or the list's routines. A subtask that
 * matches keeps its parent in view. All of it ends when the view changes.
 */
export class TaskFilter {
  readonly #ws: Workspace;
  /** What's typed; null while the field is closed */
  query = $state<string | null>(null);
  /** Opening the field (F) focuses it */
  focus: (() => void) | undefined;

  /** The tags chosen in the filter bar (session state, not saved) */
  tags = $state<string[]>([]);
  /** The tags left out in the filter bar: tasks with one (or one inside it) are hidden */
  excludedTags = $state<string[]>([]);
  /**
   * The assignees chosen in the filter bar (user IDs, or `none` for nobody), taken in or left out
   * (session state too)
   */
  readonly assignees = new SvelteMap<string, AssigneePick>();
  /** The kinds hidden in the filter bar's Types (session state too) */
  readonly hiddenKinds = new SvelteSet<ItemKind>();
  /** Tasks or notes hidden: the rows are filtered (routines alone are the habits block's) */
  readonly #rowKindsHidden = $derived(this.hiddenKinds.has('task') || this.hiddenKinds.has('note'));
  /**
   * Tasks added while filtering: shown though they don't match (OLyuWU5R: a task written under
   * the filter vanished as it was saved), until the filter changes.
   */
  readonly added = new SvelteSet<string>();

  /**
   * What the tasks are matched against: what's typed, at once, or after a pause in typing when
   * there are many tasks (matching them all takes a moment on every keystroke).
   */
  #matching = $state('');
  readonly typing = $derived(!!this.#matching.trim());
  readonly active = $derived(
    this.typing ||
      this.tags.length > 0 ||
      this.excludedTags.length > 0 ||
      this.assignees.size > 0 ||
      this.#rowKindsHidden,
  );
  /** Views of tasks can be filtered */
  get available() {
    const v = this.#ws.nav.current ?? '';
    return ![
      'habits',
      'calendar',
      'updates',
      'reminders',
      'activity',
      'archive',
      'trash',
      'start',
    ].includes(v);
  }
  /** The IDs of the tasks to show while filtering */
  readonly shown = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const ids = new Set<string>();
    if (!this.active) return ids;
    const { tasks } = this.#ws.data.view;
    const matches = this.typing ? fuzzyMatcher(this.#matching) : null;
    for (const t of tasks.values()) {
      if (this.added.has(t.id)) {
        for (let at: typeof t | undefined = t; at && !ids.has(at.id);) {
          ids.add(at.id);
          at = at.parent ? tasks.get(at.parent) : undefined;
        }
        continue;
      }
      if (this.hiddenKinds.has(t.kind)) continue;
      if (matches) {
        const f = foldedOf(t);
        if (!matches(f.title, f.rest)) continue;
      }
      if (!matchesTagFilter(t.tags, this.tags)) continue;
      if (this.excludedTags.some((c) => hasTagWithin(t.tags, c))) continue;
      if (this.assignees.size && !assigneeMatches(app.assigneeOf(t)?.id ?? null, this.assignees))
        continue;
      // The task and the tasks it's inside of.
      for (let at: typeof t | undefined = t; at && !ids.has(at.id);) {
        ids.add(at.id);
        at = at.parent ? tasks.get(at.parent) : undefined;
      }
    }
    return ids;
  });

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  init() {
    $effect(() => {
      const query = this.query ?? '';
      // Cleared or closed: at once.
      if (this.#ws.data.view.tasks.size < MANY_TASKS || !query.trim()) {
        this.#matching = query;
        return;
      }
      const timer = setTimeout(() => (this.#matching = query), DEBOUNCE_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      // Another view: the filter was for the one before.
      void [this.#ws.nav.current, this.#ws.nav.tag];
      this.query = null;
      this.tags = [];
      this.excludedTags = [];
      this.assignees.clear();
      this.hiddenKinds.clear();
    });
    $effect(() => {
      // The filter changed: what was added under the one before is matched like the rest.
      void [
        this.#matching,
        this.tags,
        this.excludedTags,
        this.assignees.size,
        // Which rows are hidden, not only whether: Notes only → Tasks only changes the filter.
        this.hiddenKinds.has('task'),
        this.hiddenKinds.has('note'),
      ];
      untrack(() => this.added.clear());
    });
  }

  /**
   * What a task added while filtering takes from the filter so it matches: the chosen tags, and
   * the one person taken in (in the list shown only: elsewhere they may not be a member).
   */
  forNew(tags: string[], listId: string): { tags: string[]; assignee?: string } {
    if (!this.tags.length && !this.assignees.size) return { tags };
    const out: { tags: string[]; assignee?: string } = {
      tags: [...tags, ...this.tags.filter((t) => !tags.some((x) => tagKey(x) === tagKey(t)))],
    };
    const taken = [...this.assignees].filter(([, p]) => p === 'in').map(([id]) => id);
    if (taken.length === 1 && taken[0] !== NOBODY && this.#ws.nav.list?.id === listId)
      out.assignee = taken[0];
    return out;
  }

  hides = (id: string) => this.active && !this.shown.has(id);

  open = () => {
    if (this.query === null) chromeChanging('filter');
    this.query ??= '';
    queueMicrotask(() => this.focus?.());
    this.#prepare();
  };

  /**
   * Folds the tasks' text in idle moments while the field is open, before anything is typed:
   * the first keystroke in a big account needn't wait for it.
   */
  #prepare() {
    const tasks = this.#ws.data.view.tasks;
    inIdlePieces(
      () => [...tasks.values()],
      foldedOf,
      () => this.query !== null,
    );
  }

  close = () => {
    if (this.query !== null) chromeChanging('filter');
    this.query = null;
  };

  isTagChosen = (tag: string) => this.tags.some((t) => tagKey(t) === tagKey(tag));
  isTagExcluded = (tag: string) => this.excludedTags.some((t) => tagKey(t) === tagKey(tag));

  /** A tag's pick in the filter bar: taken in, left out, or neither */
  tagPick = (tag: string): AssigneePick | undefined =>
    this.isTagChosen(tag) ? 'in' : this.isTagExcluded(tag) ? 'out' : undefined;

  /** Sets a tag's pick (undefined: neither); a tag is only ever in one of the two */
  setTagPick = (tag: string, pick: AssigneePick | undefined) => {
    const other = (t: string) => tagKey(t) !== tagKey(tag);
    this.tags = this.tags.filter(other);
    this.excludedTags = this.excludedTags.filter(other);
    if (pick === 'in') this.tags = [...this.tags, tag];
    else if (pick === 'out') this.excludedTags = [...this.excludedTags, tag];
  };

  toggleTag = (tag: string) => {
    // The rows that go or come fold away or open (motion.svelte.ts).
    markGroupFold();
    this.tags = this.isTagChosen(tag)
      ? this.tags.filter((t) => tagKey(t) !== tagKey(tag))
      : [...this.tags, tag];
  };

  /** Tags, assignees and types */
  clearTags = () => {
    markGroupFold();
    this.tags = [];
    this.excludedTags = [];
    this.assignees.clear();
    this.hiddenKinds.clear();
  };

  /** Types' eye: hides a kind, or shows it again */
  toggleKind = (kind: ItemKind) => {
    markGroupFold();
    if (!this.hiddenKinds.delete(kind)) this.hiddenKinds.add(kind);
  };

  /**
   * Types' focus: only this kind of the `present` ones shows; again (while it's the only one
   * shown), all of them do.
   */
  focusKind = (kind: ItemKind, present: readonly ItemKind[]) => {
    markGroupFold();
    const only = this.isOnlyKind(kind, present);
    this.hiddenKinds.clear();
    if (!only) for (const k of present) if (k !== kind) this.hiddenKinds.add(k);
  };

  /** Only this kind of the `present` ones shows */
  isOnlyKind = (kind: ItemKind, present: readonly ItemKind[]) =>
    !this.hiddenKinds.has(kind) && present.every((k) => k === kind || this.hiddenKinds.has(k));
}
