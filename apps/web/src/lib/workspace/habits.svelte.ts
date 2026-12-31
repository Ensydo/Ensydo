import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { app } from '#lib/app.svelte.js';
import { prefs } from '#lib/prefs.svelte.js';
import { weekStartsOn } from '#lib/format.svelte.js';
import {
  isDueOn,
  ROUTINE_KINDS,
  type RoutineKind,
  createHabit,
  createList,
  deleteList,
  joinHabit,
  moveHabit,
  orderBetween,
  placeAt,
  setCheckin,
  setHabitDay,
  updateHabit,
  type HabitMode,
  type HabitOften,
  type RoutineSpot,
  checkKey,
  noteInvited,
  trustContact,
} from '@ensydo/kernel';
import { afterClose } from '#lib/back.svelte.js';
import { habitMoved } from '#lib/calendar-layers.svelte.js';
import { feedback } from '#lib/feedback.svelte.js';
import { routineChanges } from '#lib/form-changes.js';
import { tapped, withTaps } from '#lib/habit-taps.svelte.js';
import { listPeople, tapPlan } from '#lib/routine-view.js';
import { sharedWith } from '#lib/shared-with.js';
import type { Member } from '#lib/app/sharing.svelte.js';
import type { CheckinChange, HabitChanges } from '#lib/habits.js';
import { m } from '#lib/i18n.js';
import * as api from '#lib/api.js';
import { inviteToList, removeFromList, setRole } from '#lib/nesting.js';
import { emailOfId, type SharePlan } from '#lib/routine-share.js';
import { syncFlow } from '#lib/sync-flow.svelte.js';
import type { Habit, List } from '#lib/tasks.js';
import { undoable } from '#lib/undo.js';
import type { Workspace } from './workspace.svelte.js';
import { noteUsage } from '#lib/usage-note.js';
import { ownsList, takesRoutine } from '#lib/areas.svelte.js';
import { categoryKey, listKey, type ListFacts } from '#lib/routine-groups.js';

/**
 * A row of the Routines sidebar. Lists: the user's own routines (`mine`), a real list's
 * (`list:<id>`), the ones in lists made for a routine (`people`, Shared with people). Categories:
 * the user's category's (`cat:<id>`), none (`cat:`), Shared with me (`cat:shared`).
 */
export type HabitKey = 'mine' | 'people' | `list:${string}` | `cat:${string}`;
/** A place row (Only me, a list, Shared with people) */
const isPlace = (k: string) => !k.startsWith('cat:') && !k.startsWith('kind:');

/** Where a routine dropped into another group goes there: its order, the user's category */
export type HabitPlace = { order: string; category: string | null };
/** What a drop or a move changes of where a routine is */
type Going = Partial<HabitPlace> & { listId?: string | null };

/**
 * Moving a routine from `from` to `to` (list IDs, null the user's own) changes who sees it: either
 * side is shared with someone (agents left out)
 */
export const sharingChanges = (from: string | null, to: string | null): boolean =>
  from !== to && [from, to].some((id) => !!id && sharedWith(id).length > 0);

/**
 * A question a routine's tap asks before it writes (4hmBGNL8), or its Add sheet: `slip` (Avoid:
 * "Log a slip", so a stray tap never breaks a run), `who` (a chore on someone else's turn: "Sam's
 * turn. Who did it?"), `change` (the undo toast's Change: who did it, logged for them) and `add`
 * (any amount for a day: step buttons, All, a number).
 */
export type RoutineAsk = {
  kind: 'slip' | 'who' | 'change' | 'add';
  id: string;
  date: string;
  /** `who`: whose turn it is */
  turn?: string;
};

/** Now, for a timestamp (not a reactive date) */
const nowIso = () => new Date(Date.now()).toISOString();

/** How Share goes on (KSGxtCti; `HabitUi.shareWith`) */
export interface ShareOpts {
  /** Add … to all of the list instead */
  widen?: { listId: string; add: string[] };
  /** The people ticked, with the keys their lists know (people still invited aren't kept) */
  users?: Record<string, Member>;
  /** (6p0xZrPZ) Of the people ticked, who only watches: invited to read only */
  watchers?: readonly string[];
}

/**
 * A habit opened or made wherever habits show (a list's rows, Today, search, a reminder, the
 * Habits page): its details open in place like a task's, in a sheet on phones and the side panel
 * on desktop, and New habit and Edit open the editor over the page. The Habits tool is the
 * overview; nothing needs to go there (s1erLSiw).
 */
export class HabitUi {
  readonly #ws!: Workspace;

  #openId = $state<string | null>(null);
  /** The view it was opened in */
  #openIn = $state<string | undefined>();
  /**
   * The habit whose details are open: only in the view it was opened in, so it closes in the same
   * frame as the view changes. (Closed only by viewChanged's effect, a frame later, the Habits
   * page's habit opened HabitLayer's sheet over the next tool for that frame: a dark flash.)
   */
  get openId() {
    return this.#openIn === this.#ws.nav.current ? this.#openId : null;
  }
  set openId(id: string | null) {
    this.#openId = id;
    this.#openIn = this.#ws.nav.current;
  }
  /** The New habit editor */
  creating = $state(false);
  /** The list a new habit goes into (New habit from a list); null: the user's own */
  newList = $state<string | null>(null);
  /** A new habit's name as far as it was typed while the editor was still loading */
  typed = $state('');
  /** A new habit's category, when it was added by a category's + */
  newCategory = $state<string | null>(null);
  /**
   * A new routine's place among the others, when + was let go among them on the Routines page
   * (YwdvASCZ): its order there, kept if it's saved into that list and category
   */
  #newPlace: { order: string; listId: string | null; category: string | null } | null = null;
  /** The habit being edited */
  editing = $state<Habit | null>(null);
  /** The habit Move to a list is open for */
  moving = $state<Habit | null>(null);
  /**
   * Dropped into another list on the Routines page (NATTSBKu): Move to a list opens with it
   * picked, and moving there puts the routine where it was dropped
   */
  movingTo = $state<{ listId: string | null; place: HabitPlace } | null>(null);
  /** Phones: the habit whose sheet made way for the editor (or Move), to open again after it */
  #editedFrom: string | null = null;

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Every habit, the archived ones too */
  readonly all = $derived([...this.#ws.data.view.habits, ...this.#ws.data.view.archivedHabits]);
  /**
   * A routine moving (into a list, out of one, or into a list of its own made by Share) whose
   * details stay open beside it: the move copies it to a new ID, so until the copy is there and
   * `openId` follows it, the details show it as it was. (Closed for the move and opened again
   * after, the panel slid out and back in and the page's column widened and narrowed with it.)
   */
  #carried = $state.raw<{ from: string; habit: Habit } | null>(null);
  /** The routines moved since the start: the ID each had, and the one it got (`now`) */
  readonly #moved = new SvelteMap<string, string>();
  /**
   * The ID the routine that was `id` has now. A move gives it a new one, and what's on the screen
   * (a card being dragged, a sheet) or waits to be saved may still have the old one.
   */
  now = (id: string) => {
    for (let to; (to = this.#moved.get(id));) id = to;
    return id;
  };
  /** The routine `id`, also when it moved since and has another one (`now`) */
  find = (id: string): Habit | undefined => {
    const now = this.now(id);
    return this.all.find((h) => h.id === id) ?? this.all.find((h) => h.id === now);
  };
  /** A move of `id` was written: `to` is its ID now. (Moved on by it: from the one it had by then.) */
  #movedTo(id: string, to: string) {
    const from = this.now(id);
    if (from === to) return;
    this.#moved.set(from, to);
    habitMoved(from, to);
  }
  /** The drops and moves being saved, in their order (`going`) */
  #going: { id: string; to: Going }[] = [];
  /** `h` as it'll be once the drops and moves of it on their way are saved: what the next one starts from */
  asGoing = (h: Habit): Habit => {
    const id = this.now(h.id);
    const its = this.#going.filter((g) => this.now(g.id) === id);
    return its.length ? Object.assign({ ...h }, ...its.map((g) => g.to)) : h;
  };
  /** `save` puts the routine `id` where `to` says; until it ends, `asGoing` has it there */
  going = <T>(id: string, to: Going, save: Promise<T>) => {
    const its = { id, to };
    this.#going.push(its);
    return save.finally(() => (this.#going = this.#going.filter((g) => g !== its)));
  };
  /** Whether a move into the list is waiting, other than the first one of `id` (being written) */
  #goingInto(listId: string, id: string) {
    const its = this.#going.find((g) => this.now(g.id) === this.now(id));
    return this.#going.some((g) => g !== its && g.to.listId === listId);
  }
  readonly open = $derived.by(() => {
    if (!this.openId) return null;
    const found = this.find(this.openId);
    if (found || !this.#carried) return found ?? null;
    return this.now(this.#carried.from) === this.now(this.openId) ? this.#carried.habit : null;
  });
  /** A moved routine's new ID and the key its open details had before (see `openKey`) */
  #followed = $state<{ id: string; key: string } | null>(null);
  /**
   * What the open details are keyed by: the routine's ID, or, after it moved to a new one with
   * them open, the key it had before. Keyed by the ID, the details were built anew for the copy
   * and faded in again a frame later.
   */
  get openKey() {
    const id = this.openId;
    return id && this.#followed?.id === id ? this.#followed.key : id;
  }
  /**
   * The routine's details as it moves to a new ID (`move`, giving that ID): kept open on a
   * desktop when they were (or opened after when `open`); a phone's sheet closes for it. Only in
   * the view it was moved in: gone on to the calendar before the move was done, they opened over
   * it (xDzlhfj8).
   */
  async #moveOpen(h: Habit, open: boolean, move: () => Promise<string | undefined>) {
    const wasOpen = !!this.openId && this.now(this.openId) === this.now(h.id);
    const phone = this.#ws.shell.phone;
    const view = this.#ws.nav.current;
    if ((open || wasOpen) && phone) this.openId = null;
    this.#editedFrom = null;
    const carried = { from: h.id, habit: h };
    if (wasOpen && !phone) this.#carried = carried;
    try {
      const id = await move();
      // Still on it (nothing else opened meanwhile): its details follow it to its new ID
      const free = !this.openId || this.now(this.openId) === this.now(h.id);
      if (id && !phone && (open || wasOpen) && free && this.#ws.nav.current === view) {
        if (this.openId) this.#followed = { id, key: this.openKey! };
        this.openId = id;
      }
      return id;
    } finally {
      if (this.#carried === carried) this.#carried = null;
    }
  }
  /**
   * The lists habits can go into (the Inbox stays the user's own; a list made for a routine is
   * never offered as a list)
   */
  readonly lists = $derived(
    this.#ws.data.view.lists.filter((l) => !l.inbox && !l.archivedAt && !l.forRoutine),
  );
  /** `listId` if a new routine can go right into it (takesRoutine), else none: the user's own */
  #place = (listId: string | null) =>
    this.#ws.data.view.lists.some((l) => l.id === listId && takesRoutine(l)) ? listId : null;
  /** On the Habits page */
  readonly onPage = $derived(this.#ws.nav.current === 'habits');
  /**
   * What the Habits page shows, as the calendar's lists (the calendar review's sidebar): every habit until its row in the sidebar (Places on phones) is
   * switched off. `mine` is the user's own habits, `list:<id>` a list's; synced across devices in
   * the settings record's `habitsHidden`, as the calendar's `calendarHidden`.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built anew in the derived
  readonly #hidden = $derived(new Set(app.synced.habitsHidden.current));
  /** The lists made for a routine (List.forRoutine): their routines are Shared with people */
  readonly #marked = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built anew in the derived
    new Set(this.#ws.data.view.lists.filter((l) => l.forRoutine).map((l) => l.id)),
  );
  /** What grouping and the sidebar know of the lists (routine-groups.ts) */
  readonly facts: ListFacts = {
    owns: ownsList,
    marked: (id) => this.#marked.has(id),
    isMe: (id) => id === app.personalSpace,
  };
  /** The place row a habit shows under */
  keyOf = (h: Habit): HabitKey => listKey(h, this.facts) as HabitKey;
  /** The category row a habit shows under */
  catKeyOf = (h: Habit): HabitKey => `cat:${categoryKey(h, this.facts)}`;
  /** Every place with a habit in it: the user's own first, Shared with people last */
  readonly keys = $derived.by((): HabitKey[] => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read within the derived
    const keys = new Set<HabitKey>();
    for (const h of this.#ws.data.view.habits) keys.add(this.keyOf(h));
    const rank = (k: HabitKey) => (k === 'mine' ? 0 : k === 'people' ? 2 : 1);
    return [...keys].sort((a, b) => rank(a) - rank(b));
  });
  /**
   * Every category row with a habit in it: the categories in their order, then none, then Shared
   * with me
   */
  readonly catKeys = $derived.by((): HabitKey[] => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read within the derived
    const keys = new Set<string>();
    for (const h of this.#ws.data.view.habits) keys.add(this.catKeyOf(h));
    return [
      ...this.#ws.data.view.habitCategories.map((c) => `cat:${c.id}` as const),
      'cat:' as const,
      'cat:shared' as const,
    ].filter((k) => keys.has(k));
  });
  /**
   * Soloed rows, as a mixer's S: while any place (Only me, a list) is
   * soloed, only the soloed places show; the kinds the same, apart. `mine`, `list:<id>`,
   * `kind:<kind>`; this device.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built anew in the derived
  readonly #solo = $derived(new Set(prefs.habitsSolo.current));
  /** The kinds of routine there are */
  readonly kinds = $derived(
    ROUTINE_KINDS.filter((k) => this.#ws.data.view.habits.some((h) => h.routine.kind === k)),
  );
  // Only rows that are there count: a soloed list deleted or emptied since doesn't hide the rest
  readonly #placeSolo = $derived(this.keys.some((k) => this.#solo.has(k)));
  readonly #catSolo = $derived(this.catKeys.some((k) => this.#solo.has(k)));
  readonly #kindSolo = $derived(this.kinds.some((k) => this.#solo.has(`kind:${k}`)));
  soloed = (key: HabitKey | `kind:${RoutineKind}`) => this.#solo.has(key);
  /** Solos a row, or unsolos it (the last one unsoloed, the switches count again) */
  toggleSolo = (key: HabitKey | `kind:${RoutineKind}`) => this.soloMany([key], !this.soloed(key));
  soloMany = (keys: (HabitKey | `kind:${RoutineKind}`)[], on: boolean) => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read within the call
    const next = new Set(prefs.habitsSolo.current);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    prefs.habitsSolo.current = [...next];
  };
  shown = (key: HabitKey) =>
    (isPlace(key) ? this.#placeSolo : this.#catSolo) ? this.#solo.has(key) : !this.#hidden.has(key);
  /** Whether the page shows a routine by its place and its category (the kinds: `passes`) */
  placed = (h: Habit) => this.shown(this.keyOf(h)) && this.shown(this.catKeyOf(h));
  /** The kinds the page shows (the sidebar's Do, Avoid, Chore switches; this device) */
  kindShown = (kind: RoutineKind) =>
    // One kind left: it has no switch (HabitShowTree), so nothing can hide it
    this.kinds.length <= 1
      ? true
      : this.#kindSolo
        ? this.#solo.has(`kind:${kind}`)
        : !prefs.habitKindsHidden.current.includes(kind);
  toggleKind = (kind: RoutineKind) => {
    if (this.#kindSolo) return this.toggleSolo(`kind:${kind}`);
    const all = prefs.habitKindsHidden.current;
    prefs.habitKindsHidden.current = all.includes(kind)
      ? all.filter((k) => k !== kind)
      : [...all, kind];
  };
  onlyKind = (kind: RoutineKind) => {
    this.#clearSolo('kind');
    prefs.habitKindsHidden.current = ROUTINE_KINDS.filter((k) => k !== kind);
  };
  #clearSolo = (which: 'place' | 'cat' | 'kind' | 'all') =>
    (prefs.habitsSolo.current = prefs.habitsSolo.current.filter(
      (k) =>
        which !== 'all' &&
        !(which === 'kind'
          ? k.startsWith('kind:')
          : which === 'cat'
            ? k.startsWith('cat:')
            : isPlace(k)),
    ));
  /** Only the routines that matter today (the sidebar's Relevant today; this device) */
  get todayOnly() {
    return prefs.habitsTodayOnly.current;
  }
  set todayOnly(on: boolean) {
    prefs.habitsTodayOnly.current = on;
  }
  /**
   * Whether the page shows a routine by its kind and, with Relevant today, whether it's due
   * today (Today's rule, isDueOn: Do on its days or until its period's goal is met, a chore from
   * its due date until done; Avoid every day). Done today still shows.
   */
  passes = (h: Habit, today: string) =>
    this.kindShown(h.routine.kind) &&
    (!this.todayOnly || h.routine.kind === 'avoid' || isDueOn(h.data, today, weekStartsOn()));
  /** How many keys with habits are hidden, and kinds */
  readonly hiddenCount = $derived(
    this.keys.filter((k) => !this.shown(k)).length +
      this.catKeys.filter((k) => !this.shown(k)).length +
      this.kinds.filter((k) => !this.kindShown(k)).length,
  );
  toggle = (key: HabitKey) => this.setMany([[key, !this.shown(key)]]);
  /** Shows `key` and hides the rest of its kind of row (places, or categories) */
  only = (key: HabitKey) => {
    const place = isPlace(key);
    this.#clearSolo(place ? 'place' : 'cat');
    this.setMany((place ? this.keys : this.catKeys).map((k) => [k, k === key]));
  };
  /** Every place off (the kinds and categories stay: switching one back on shows its routines) */
  hideAll = () => {
    this.#clearSolo('place');
    this.setMany(this.keys.map((k) => [k, false]));
  };
  unhideAll = () => {
    this.#clearSolo('all');
    this.setMany([...this.keys, ...this.catKeys].map((k) => [k, true]));
    prefs.habitKindsHidden.current = [];
  };
  /**
   * Where the Habits page's New habit puts a habit: the one list left shown when others are
   * switched off, else the user's own
   */
  readonly pageList = $derived.by(() => {
    if (!this.hiddenCount) return null;
    const on = this.keys.filter((k) => this.shown(k));
    const [only] = on;
    return on.length === 1 && only?.startsWith('list:') ? only.slice(5) : null;
  });
  /** Shows or hides several keys (an area's lists) */
  setMany = (changes: [HabitKey, boolean][]) => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built and read within the call
    const hidden = new Set(app.synced.habitsHidden.current);
    let changed = false;
    for (const [key, on] of changes) {
      // Soloing: a switch adds the row to the soloed ones or takes it out
      if (isPlace(key) ? this.#placeSolo : this.#catSolo) {
        this.soloMany([key], on);
        continue;
      }
      if (on === !hidden.has(key)) continue;
      changed = true;
      if (on) hidden.delete(key);
      else hidden.add(key);
    }
    if (changed) app.synced.habitsHidden.current = [...hidden];
  };

  init() {
    const ws = this.#ws;
    let view = untrack(() => ws.nav.current);
    $effect(() => {
      const now = ws.nav.current;
      if (now === view) return;
      view = now;
      untrack(this.viewChanged);
    });
    $effect(() => {
      if (ws.sel.selectedId) untrack(this.taskOpened);
    });
  }

  /** Another view: closed for good, unless it was opened there (All habits) */
  viewChanged = () => {
    if (this.#openIn !== this.#ws.nav.current) this.#openId = null;
  };

  /** A task opened: the habit makes way (one set of details at a time) */
  taskOpened = () => {
    this.openId = null;
  };

  /** Opens a habit's details where the user is */
  show = (id: string) => {
    this.#ws.sel.selectedId = null;
    this.openId = id;
  };

  /**
   * A habit's reminder or link: its details open in its list when it is in one (and that list
   * is there to open), else in the Habits page, where its row is switched on if it was off.
   */
  reveal = (id: string) => {
    const h = this.all.find((x) => x.id === id);
    const list = h?.listId ? this.lists.find((l) => l.id === h.listId) : undefined;
    if (h && !list)
      this.setMany([
        [this.keyOf(h), true],
        [this.catKeyOf(h), true],
      ]);
    this.#ws.nav.show(list ? list.id : 'habits');
    this.show(id);
  };

  /** The Habits page, with this habit open there */
  showAll = (h: Habit) => {
    // Its rows may be switched off: show them again, or the page wouldn't have it.
    this.setMany([
      [this.keyOf(h), true],
      [this.catKeyOf(h), true],
    ]);
    const phone = this.#ws.shell.phone;
    // Phones: the sheet goes first (Back stays in step); the page opens on the cards.
    if (phone) {
      this.openId = null;
      void afterClose(() => this.#ws.nav.show('habits'));
      return;
    }
    this.#ws.nav.show('habits');
    this.openId = h.id;
  };

  /**
   * New habit, going into `listId` if that takes one (else the user's own, as on the page of an
   * area); `order`: its place there
   */
  create = (
    listId: string | null = null,
    category: string | null = null,
    order: string | null = null,
  ) => {
    listId = this.#place(listId);
    // Routines hidden in the list's Types: the new one shows with them again.
    if (listId) this.#ws.filter.hiddenKinds.delete('habit');
    this.newList = listId;
    this.newCategory = category;
    this.#newPlace = order ? { order, listId, category } : null;
    this.creating = true;
  };

  /**
   * Phones: + let go among routines (YwdvASCZ: the Routines page's, a list's, Today's): a new one
   * there, next to the one it was let go by, or into a category shown without any (folded: it
   * unfolds, as its Add a routine does). Where that is, the kernel says (placeAt).
   */
  createAt = (spot: RoutineSpot) => {
    if (!('routine' in spot)) {
      const folded = prefs.habitCategoriesFolded.current;
      if (folded.includes(spot.category))
        prefs.habitCategoriesFolded.current = folded.filter((k) => k !== spot.category);
    }
    // (Only what the place depends on goes over to the kernel, not every check-in.)
    const place = placeAt(
      this.#ws.data.view.habits.map(({ id, listId, category, order }) => ({
        id,
        listId,
        category,
        order,
      })),
      this.lists.filter(takesRoutine).map((l) => l.id),
      spot,
    );
    this.create(place?.listId, place?.category, place?.order);
    this.#dropped = place && 'routine' in spot ? { order: place.order, spot } : null;
  };

  /** The last routine + was let go beside, and the place the new one is stored at */
  #dropped: { order: string; spot: { routine: string; before: boolean } } | null = null;

  /** Beside which routine + was let go for `h` (known by its place: it's new when this is asked) */
  droppedBy = (h: Habit) => (this.#dropped?.order === h.order ? this.#dropped.spot : null);

  /**
   * Phones: Habit from what the blue + offers when held (iDxDy60T): once its sheet has gone, a new
   * habit in the list shown if it can hold habits.
   */
  fromFab = () => {
    const listId = this.#ws.nav.list?.id;
    void afterClose(() => this.create(listId));
  };

  /**
   * Phones: the details sheet goes first, then `then` opens what's next (it would open under the
   * sheet), and the details come back once that's closed. One after the other, so Back stays in
   * step.
   */
  #fromSheet(h: Habit, then: () => void) {
    if (!this.#ws.shell.phone) {
      then();
      return;
    }
    this.#editedFrom = h.id;
    this.openId = null;
    void afterClose(then);
  }

  edit = (h: Habit) => this.#fromSheet(h, () => (this.editing = h));
  startMove = (h: Habit) => this.#fromSheet(h, () => (this.moving = h));

  #back() {
    const id = this.#editedFrom;
    this.#editedFrom = null;
    if (id && this.#ws.shell.phone) void afterClose(() => (this.openId = id));
  }

  editorClosed = () => {
    this.editing = null;
    this.creating = false;
    this.typed = '';
    this.newCategory = null;
    this.newList = null;
    this.#newPlace = null;
    this.#back();
  };

  moveClosed = () => {
    this.moving = null;
    this.movingTo = null;
    // (Moved, moveTo forgot the habit: a moved one is a new habit.)
    this.#back();
  };

  #run<T>(
    fn: (engine: ReturnType<Workspace['data']['engine']>) => Promise<T>,
    options?: Parameters<Workspace['data']['edit']>[1],
  ) {
    const { data } = this.#ws;
    return data.edit(() => fn(data.engine()), options);
  }

  /**
   * Checks a habit in (or out) for a day, wherever habits are ticked. Shown at once (`withTaps`),
   * not when the edit is done (RB30etuU). The stored habit goes in: a Together habit's own count
   * is worked out from what's stored, not from what's still on its way.
   */
  checkin = (id: string, date: string, change: CheckinChange) => {
    const h = this.find(id);
    // Someone else's routine the user only watches (6p0xZrPZ): theirs to check off, not this user's
    if (!h || h.watching) return;
    const shown = tapped(h.id, date, change);
    void this.#run((e) => setHabitDay(e, h, date, change)).finally(shown);
  };

  /** The question or Add sheet open for a routine (RoutineAsk.svelte) */
  ask = $state<RoutineAsk | null>(null);

  /** A habit's list's people for turns (listPeople): undefined until they're fetched */
  members = (h: Habit): string[] | undefined =>
    h.listId ? listPeople(app.membersOf(h.listId), app.personalSpace) : undefined;

  /** A list's people for turns, by its ID (Today's filter) */
  people = (listId: string): string[] | undefined =>
    listPeople(app.membersOf(listId), app.personalSpace);

  /**
   * A tap on a routine's ring (or a row's swipe), as `tapPlan` says: Do adds its step; Avoid asks
   * "Log a slip" first; a chore on someone else's turn asks who did it, else it's done by the
   * user, and in a shared list the undo toast says so with Change (log it for someone else).
   */
  tap = (stored: Habit, date: string): boolean => {
    // Someone else's routine this user only watches (6p0xZrPZ): nothing to check off
    if (stored.watching) return false;
    const h = withTaps(stored);
    const me = app.personalSpace ?? '';
    const plan = tapPlan(h, date, me, this.members(h));
    if ('ask' in plan) {
      this.ask =
        plan.ask === 'slip'
          ? { kind: 'slip', id: h.id, date }
          : { kind: 'who', id: h.id, date, turn: plan.turn };
      return false;
    }
    const was = h.byPerson[me]?.[date];
    const before = h.data.checkins[date];
    this.checkin(h.id, date, plan.write);
    if (!plan.toast) return true;
    undoable(
      m.routine_card_done_by_you(),
      // (The day's total as it was: setHabitDay takes the others' share off it.)
      () =>
        this.checkin(h.id, date, {
          count: before?.count ?? 0,
          skipped: !!before?.skipped,
          for: was?.for ?? null,
        }),
      {
        action: {
          label: m.routine_card_change(),
          run: () => (this.ask = { kind: 'change', id: h.id, date }),
        },
      },
    );
    return true;
  };

  /**
   * Credits the user's check-in of a day to `member` (null or the user: their own): "logged for
   * Sam". Only `for` changes; the count stays.
   */
  credit = (id: string, date: string, member: string | null) => {
    const me = app.personalSpace;
    const to = member === me ? null : member;
    void this.#run((e) => setCheckin(e, id, date, { for: to }));
  };

  join = (id: string, on: boolean) => void this.#run((e) => joinHabit(e, id, on));

  /** The icon or colour, picked on the details' icon */
  restyle = (id: string, c: { icon?: string | null; color?: string | null }) =>
    void this.#run((e) => updateHabit(e, id, c));

  /** Its description, typed in its details over `was`: what came into it since stays */
  describe = (id: string, description: string, was?: string) =>
    void this.#run((e) => updateHabit(e, id, { description }, was));

  /** `was`: the routine as its editor opened; only what differs from it is written */
  save = (id: string | null, c: HabitChanges, was?: HabitChanges) => {
    if (id) {
      const changes = was ? routineChanges(c, was) : c;
      if (Object.keys(changes).length)
        void this.#run((e) => updateHabit(e, id, changes, was?.description));
      return;
    }
    const { listId: picked = null, ...values } = c;
    // (Again: a sync can have made it view-only while the editor was open.)
    const listId = this.#place(picked);
    const habits = this.#ws.data.view.habits;
    // Where + was let go, if it's still going there (the editor can change its list or category)
    const place = this.#newPlace;
    this.#newPlace = null;
    const order =
      place && place.listId === listId && (listId || place.category === (values.category ?? null))
        ? place.order
        : orderBetween(habits.at(-1)?.order ?? null, null);
    const startDate = this.#ws.nav.today;
    void this.#run(async (e) => {
      const id = await createHabit(e, { ...values, order, startDate }, listId);
      noteUsage('routine_created');
      // Desktop shows the new habit's details in the side panel; phones stay where they were.
      if (!this.#ws.shell.phone) this.show(id);
    });
  };

  /**
   * The guide's week-1 offer (X6hx668Y): a routine made from a task, every day or on its days.
   * Resolves to its ID, so Undo can take it away again (`unmake`).
   */
  fromTask = (name: string, often: HabitOften) => {
    const habits = this.#ws.data.view.habits;
    const order = orderBetween(habits.at(-1)?.order ?? null, null);
    const startDate = this.#ws.nav.today;
    return this.#run(async (e) => {
      const id = await createHabit(e, {
        name,
        kind: 'build',
        often,
        amount: null,
        reminders: [],
        order,
        startDate,
      });
      noteUsage('routine_created');
      return id;
    });
  };

  /** Undo of `fromTask`: the routine goes */
  unmake = (id: string) => void this.#run((e) => updateHabit(e, id, { deletedAt: nowIso() }));

  archive = (h: Habit, archived: boolean) => {
    void this.#run((e) => updateHabit(e, h.id, { archivedAt: archived ? nowIso() : null }));
    if (archived) {
      this.openId = null;
      undoable(
        m.toast_habit_archived({ name: h.name }),
        () => this.#run((e) => updateHabit(e, h.id, { archivedAt: null })),
        { short: m.undo_archived() },
      );
    }
  };

  /**
   * Moves a routine into a list (or out to the user's own). Where it was dropped (`movingTo`, the
   * sheet confirming that drop) it goes to that place. `open`: its details open beside it after
   * (desktop; Share's), else only when they were open already (a drop).
   */
  moveTo = (h: Habit, listId: string | null, mode: HabitMode, open = true) => {
    const place = this.movingTo?.listId === listId ? this.movingTo.place : undefined;
    // The list Share made for it, left empty: nothing else is in it, and it's in no sidebar to
    // delete it from, so it goes to the trash with the move
    const from = this.asGoing(h).listId;
    const emptied =
      !!from &&
      from !== listId &&
      this.#marked.has(from) &&
      ownsList(from) &&
      // (archived routines too: they'd go to the trash with it; and one on its way into it)
      !this.all.some(
        (x) => x.id !== h.id && (x.listId === from || this.asGoing(x).listId === from),
      );
    const moved = this.going(
      h.id,
      { listId, ...place },
      this.#moveOpen(h, open, () =>
        this.#run(
          async (e) => {
            const id = await moveHabit(e, h.id, listId, mode);
            this.#movedTo(h.id, id);
            // (Unless something is on its way into it by now: this one back, or another routine)
            if (emptied && !this.#goingInto(from, h.id)) await deleteList(e, from);
            // Dropped somewhere: there (its category is the user's own, wherever it is).
            if (place) await updateHabit(e, id, { ...place });
            return id;
          },
          // (A copy, then the old one goes: never both on the screen.)
          { oneChange: true },
        ),
      ),
    );
    const list = this.lists.find((l) => l.id === listId);
    feedback.note(
      list
        ? m.toast_habit_moved({ name: h.name, list: list.name })
        : m.toast_habit_moved_me({ name: h.name }),
    );
    return moved;
  };

  /**
   * A routine dragged into another list (or out to the user's own) on the Routines page
   * (NATTSBKu): moved at once while nobody else's view of it changes; else Move to a list opens
   * with that list picked, so the user sees who'll see it (or stop seeing it) before it moves.
   * Moved at once: the move, until it's stored and read back; else null.
   */
  dropInto = (h: Habit, listId: string | null, place: HabitPlace): Promise<unknown> | null => {
    this.movingTo = { listId, place };
    if (sharingChanges(this.asGoing(h).listId, listId)) {
      this.moving = h;
      return null;
    }
    const moved = this.moveTo(h, listId, h.mode, false);
    this.movingTo = null;
    return moved;
  };

  /**
   * Share with the people picked (KSGxtCti; `planShare` says what that means): into a list as it
   * is, a change to the people of the routine's own list, or a new list of its own named after it
   * with them invited. `widen`: Add … to all of the list instead (the routine goes there, the
   * people join the whole list). Addresses with no account (`emailId`) get an invitation by email.
   * An invitation that can't go out from here (offline, a key that changed) leaves the list's Share
   * dialog open, where adding them asks as usual.
   */
  shareWith = async (
    h: Habit,
    plan: SharePlan,
    mode: HabitMode,
    { widen, users = {}, watchers = [] }: ShareOpts = {},
  ) => {
    if (app.local) {
      syncFlow.needed = { kind: 'share', name: h.name || m.untitled() };
      return;
    }
    const view = () => this.#ws.data.view;
    const listOf = (id: string | null) => view().lists.find((l) => l.id === id) ?? null;
    if (widen) {
      if (this.asGoing(h).listId !== widen.listId) void this.moveTo(h, widen.listId, mode);
      else if (h.mode !== mode) this.#setMode(h, mode);
      await this.#invite(listOf(widen.listId), widen.add, users, watchers);
      return;
    }
    if (plan.kind === 'none') return;
    if (plan.kind === 'move') {
      void this.moveTo(h, plan.listId, mode);
      return;
    }
    if (plan.kind === 'members') {
      if (h.mode !== mode) this.#setMode(h, mode);
      const list = listOf(plan.listId);
      if (list && (plan.remove.length || plan.roles?.length)) {
        try {
          for (const id of plan.remove) await removeFromList(view(), list, id);
          for (const r of plan.roles ?? []) await setRole(view(), list, r.id, r.role);
        } catch {
          feedback.note(m.settings_offline());
          return;
        }
      }
      await this.#invite(list, plan.add, users, watchers);
      return;
    }
    // A new list of its own, named after it, marked as made for it: never shown as a list.
    const name = h.name || m.untitled();
    const last =
      view()
        .lists.filter((l) => !l.inbox)
        .at(-1)?.order ?? null;
    const made = { listId: '' };
    const id = await this.#moveOpen(h, true, () =>
      this.#run(
        async (e) => {
          made.listId = await createList(e, {
            name,
            order: orderBetween(last, null),
            forRoutine: true,
          });
          const id = await moveHabit(e, h.id, made.listId, mode);
          this.#movedTo(h.id, id);
          return id;
        },
        { oneChange: true },
      ),
    );
    if (!id) return;
    const moved = { id, listId: made.listId };
    await this.#invite(listOf(moved.listId), plan.people, users, watchers);
  };

  /** Only whose check-ins count changes, where it is (no "moved" note: it doesn't move) */
  #setMode(h: Habit, mode: HabitMode) {
    void this.#run((e) => moveHabit(e, h.id, h.listId, mode));
  }

  /**
   * Invites people into `list`: by user ID, with the key their lists know (or the one Someone new…
   * found), or by email (`emailId`: no account found for the address). The list's Share dialog
   * after when someone couldn't be invited here. `watchers`: invited to read only (6p0xZrPZ).
   */
  async #invite(
    list: List | null,
    people: string[],
    users: Record<string, Member>,
    watchers: readonly string[] = [],
  ) {
    if (!list) return;
    let failed = false;
    if (people.length) {
      try {
        await app.syncNow(); // the list must exist on the server first
      } catch {
        failed = true;
      }
      for (const id of failed ? [] : people) {
        const to = emailOfId(id);
        if (to) {
          // As the list's Share does for an address with no account (ShareInviteNew): noted
          // first, so the list's keys reach them once their account is ready.
          try {
            const engine = this.#ws.data.engine();
            await this.#ws.data.edit(() => noteInvited(engine, list.id, to));
            if (!(await api.invitePending(list.id, to))) failed = true;
          } catch {
            failed = true;
          }
          continue;
        }
        const who =
          users[id] ??
          this.#ws.data.view.lists.flatMap((l) => app.membersOf(l.id)).find((p) => p.id === id);
        try {
          // The key the server has for them now (their lists' copy may be from before they reset
          // it), checked against the one this device knows, as Share does.
          const fresh = who?.email ? await api.findUser(who.email).catch(() => null) : null;
          const keys = fresh?.id === id ? fresh : who;
          // Both keys: the invitation is a share box v2 (oy3ABmLw).
          if (!keys?.publicKey || !keys.kemPublicKey) throw new Error('no key');
          const user = {
            id,
            email: who?.email ?? null,
            publicKey: keys.publicKey,
            kemPublicKey: keys.kemPublicKey,
          };
          const engine = this.#ws.data.engine();
          const check = await checkKey(engine, user);
          // A key that changed since last time needs the user's explicit trust: in Share.
          if (check.status === 'changed') throw new Error('changed');
          if (check.status === 'new')
            await this.#ws.data.edit(() => trustContact(engine, user, false));
          await inviteToList(
            this.#ws.data.view,
            list,
            user,
            watchers.includes(id) ? 'viewer' : undefined,
          );
        } catch {
          failed = true;
        }
      }
    }
    if (failed) feedback.note(m.routine_share_invite_failed());
    else if (people.length)
      feedback.note(
        m.routine_share_invited({
          names: people
            .map((id) => emailOfId(id) ?? app.nameOf(id, users[id]?.email ?? null))
            .join(', '),
          list: list.name || m.untitled(),
        }),
      );
    if (failed) this.invite(list);
  }

  /**
   * Share's Invite people: the list's Share dialog. Phones: once the Share sheet has gone (its
   * Back first, so Back stays in step), and the details don't come back over it.
   */
  invite = (list: List) => {
    this.#editedFrom = null;
    if (this.#ws.shell.phone) void afterClose(() => this.#ws.lists.share(list));
    else this.#ws.lists.share(list);
  };

  /** A routine's Share: its list's people, or Start syncing without an account */
  share = (h: Habit) => {
    if (app.local) syncFlow.needed = { kind: 'share', name: h.name || m.untitled() };
    else this.startMove(h);
  };

  /**
   * (6p0xZrPZ) Stops watching someone else's routine: leaves its list, after LeaveListDialog
   * asks (once the details sheet is out of the way on a phone).
   */
  unwatch = (h: Habit) => {
    const list = h.listId ? this.#ws.data.view.lists.find((l) => l.id === h.listId) : null;
    if (!list) return;
    if (this.#ws.shell.phone) {
      this.openId = null;
      void afterClose(() => (this.#ws.lists.leaving = list));
    } else this.#ws.lists.leaving = list;
  };

  /**
   * Someone else's routine in a list made for it (List.forRoutine): the user can leave that list
   * from the routine (unwatch's LeaveListDialog), since it's in no sidebar to leave it from
   */
  canLeave = (h: Habit) => !!h.listId && this.#marked.has(h.listId) && !ownsList(h.listId);

  remove = (h: Habit) => {
    this.openId = null;
    void this.#run((e) => updateHabit(e, h.id, { deletedAt: nowIso() }));
    undoable(
      m.toast_habit_deleted({ name: h.name }),
      () => this.#run((e) => updateHabit(e, h.id, { deletedAt: null })),
      { short: m.undo_deleted() },
    );
  };
}
