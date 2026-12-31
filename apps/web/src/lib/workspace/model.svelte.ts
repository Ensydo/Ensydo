/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import { areaLabel, sidebarAreas } from '#lib/areas.svelte.js';
import { PersistedState } from 'runed';
import { untrack } from 'svelte';
import { app } from '#lib/app.svelte.js';
import {
  BOARD_GROUPINGS,
  arrange,
  arrangeNotes,
  listView,
  arrangeToday,
  defaultConfig,
  lastActivity,
  sortingLabel,
  storeChoices,
  viewConfig,
  type HeldActivity,
  type StoredViewConfig,
  type TaskGroup,
  type ViewConfig,
} from '#lib/arrange.js';
import type { ListAlign, ListWidth } from '#lib/appearance.js';
import { addDays } from '#lib/dates.js';
import { getLocale, m } from '#lib/i18n.js';
import { prefs } from '#lib/prefs.svelte.js';
import { shownSections } from '#lib/shopping.js';
import {
  allTags,
  anytimeTasks,
  assignedTasks,
  completedGroups,
  sectionGroups,
  somedayTasks,
  taggedTasks,
  todayTasks,
  upcomingTasks,
  type Task,
} from '#lib/tasks.js';
import type { Section } from '@ensydo/kernel';
import {
  doneTasks,
  filterTasks,
  inSomeday,
  inUpcoming,
  isApart,
  matchesFilter,
  noteTasks,
  pinnedTasks,
  subtasksAway,
  subtasksWith,
  tagKey,
  taggedWithin,
  todayDone,
} from '@ensydo/kernel';
import { kept, keptGroups, keptItems } from './kept.js';
import { doneOf } from './list-looks.js';
import { CONFIGURABLE } from './views.js';
import type { Workspace } from './workspace.svelte.js';

/** What a row shows of its list: its name with its area (`label`) and its icon */
export interface ListLabel {
  name: string;
  label: string;
  icon: string | null;
  color: string | null;
  inbox: boolean;
}

const lower = (s: string) => (getLocale() === 'de' ? s : s.toLowerCase());

/** What the view shown contains: its tasks, grouped and sorted by its configuration. */
/** This device's defaults for lists: chosen with Use for new lists, else the app's own */
const listDefault = (): ViewConfig => prefs.listDefaults.current.view ?? defaultConfig('list');

const NO_SECTIONS: ReadonlySet<string> = new Set();

export class ViewModel {
  readonly #ws!: Workspace;

  /** Grouping and sorting of the views that aren't lists (a list's are in `nav.looks`), per device. */
  /** The views' options chosen on this device, by kind (`StoredViewConfig`: only what was chosen) */
  readonly viewConfigs = new PersistedState<Record<string, StoredViewConfig>>(
    'ensydo:view-config',
    {},
  );

  /**
   * Completed tasks shown in Anytime's Completed until oA7g6iFw (and before bxotNFbE in every
   * list): now Anytime's starting value (`#viewDoneOf`); no longer written.
   */
  readonly #viewDone = new PersistedState('ensydo:show-done', false);
  /**
   * How the views of tasks (Today, Upcoming, a tag, …) show their completed tasks, each its own
   * on this device, as a list's (`nav.looks`; oA7g6iFw), by `#doneKey`
   */
  readonly #viewDones = new PersistedState<
    Record<string, { showDone: boolean; doneSection: boolean }>
  >('ensydo:view-done', {});
  /** The view of tasks shown, as `#viewDones` keeps it: a tag and a saved filter each their own */
  readonly #doneKey = $derived(
    this.#nav.tag
      ? `tag:${tagKey(this.#nav.tag)}`
      : this.#nav.savedFilter
        ? `filter:${this.#nav.savedFilter.id}`
        : (this.#nav.current ?? ''),
  );
  /** The shown view's choice; Anytime's Completed starts as it was (a section, open or not) */
  readonly #viewDoneOf = $derived(
    this.#viewDones.current[this.#doneKey] ?? {
      showDone: this.#doneKey === 'anytime' && this.#viewDone.current,
      doneSection: true,
    },
  );
  /**
   * Shown completed tasks went in a Completed section at a list's end on this whole device. Now it is only the starting value of lists that haven't chosen (`doneOf`); no longer written.
   */
  readonly #doneSection = new PersistedState('ensydo:done-section', false);

  /** The shown list's choice of how its completed tasks show, or null outside a list */
  readonly #listDone = $derived(
    this.#nav.list
      ? doneOf(this.#nav.looks.current, this.#nav.list.id, this.#doneSection.current)
      : null,
  );

  /**
   * Completed tasks are shown (this device's choice, per list since bxotNFbE: a filter isn't
   * synced and doesn't carry over to other lists): on a board, its Completed column unfolded;
   * in a list, among the open ones (the filter bar's Completed chip).
   */
  readonly doneOpen = {
    get: () => (this.#listDone ?? this.#viewDoneOf).showDone,
    set: (on: boolean) => {
      const list = this.#nav.list;
      if (list) this.#nav.chooseLook(list.id, { showDone: on });
      else this.#chooseViewDone({ showDone: on });
    },
    get current() {
      return this.get();
    },
    set current(on: boolean) {
      this.set(on);
    },
  };

  /** Shows the completed tasks of the list `id` (a completed task opened from elsewhere). */
  showDoneIn = (id: string) => {
    this.#nav.chooseLook(id, { showDone: true });
  };

  /**
   * How a list shows its completed tasks, the filter bar's Completed chip going round: not at
   * all, in their places among the open ones, or in a Completed section at the end.
   */
  get doneMode(): 'off' | 'inline' | 'section' {
    const done = this.#listDone ?? this.#viewDoneOf;
    return !done.showDone ? 'off' : done.doneSection ? 'section' : 'inline';
  }
  set doneMode(mode) {
    const look = {
      showDone: mode !== 'off',
      // Off keeps where they'd go next time.
      ...(mode === 'off' ? {} : { doneSection: mode === 'section' }),
    };
    const list = this.#nav.list;
    if (list) this.#nav.chooseLook(list.id, look);
    else this.#chooseViewDone(look);
  }

  /**
   * A smart view's board's Completed chip: its completed tasks shown or not, keeping whether its
   * list layout puts them in a section (a board has them in its columns either way; Sk7dTdLv).
   */
  showViewDone = (show: boolean) => this.#chooseViewDone({ showDone: show });

  #chooseViewDone(look: { showDone?: boolean; doneSection?: boolean }) {
    this.#viewDones.current = {
      ...this.#viewDones.current,
      [this.#doneKey]: { ...this.#viewDoneOf, ...look },
    };
  }

  readonly tags = $derived(allTags(this.#view));
  readonly tagNames = $derived(this.tags.map((t) => t.tag));
  // These four stay the same Maps while no list's own fields change: every task edit makes the
  // view's lists anew, and with them every rendered row's props (bszVigRP; ./kept.ts).
  #listNames?: ReadonlyMap<string, string>;
  readonly listNames = $derived(
    (this.#listNames = kept(
      this.#listNames,
      new Map(this.#view.lists.map((l) => [l.id, l.name || m.untitled()])),
    )),
  );
  #listsById?: ReadonlyMap<string, ListLabel>;
  /** Lists by ID, for a row's list name (with its area) and its icon. */
  readonly listsById = $derived(
    (this.#listsById = kept(
      this.#listsById,
      new Map(
        this.#view.lists.map((l) => [
          l.id,
          {
            name: l.name,
            label: areaLabel(this.#view.lists, l),
            icon: l.icon,
            color: l.color,
            inbox: l.inbox,
          },
        ]),
      ),
    )),
  );
  #sectionNames?: ReadonlyMap<string, string>;
  readonly sectionNames = $derived(
    (this.#sectionNames = kept(
      this.#sectionNames,
      new Map(
        this.#view.lists.flatMap((l) => l.sections.map((s) => [s.id, s.name || m.untitled()])),
      ),
    )),
  );
  #sectionsKept?: ReadonlyMap<string, readonly Section[]>;
  /**
   * Each list's sections, by list: the same Map while no list's sections change (the view keeps a
   * list's array until they do), so the rows that read it aren't worked out again on every read
   * (jwrTKxzX).
   */
  readonly #sectionsById = $derived(
    (this.#sectionsKept = kept(
      this.#sectionsKept,
      new Map(this.#view.lists.map((l) => [l.id, l.sections])),
    )),
  );
  /** A list's sections (what `isApart` calls a known section), by its sections' array */
  #knownSets = new WeakMap<readonly Section[], ReadonlySet<string>>();
  #knownOf = (listId: string): ReadonlySet<string> => {
    const sections = this.#sectionsById.get(listId);
    if (!sections) return NO_SECTIONS;
    let known = this.#knownSets.get(sections);
    if (!known) this.#knownSets.set(sections, (known = new Set(sections.map((x) => x.id))));
    return known;
  };
  /**
   * In a list by its sections (and a board's columns), a subtask in another section than its
   * parent is a row of its own there, its parent named on it (3sjHeZGe): that parent, if so.
   */
  apartFrom = (t: Task): Task | undefined => {
    const parent = t.parent ? this.#view.tasks.get(t.parent) : undefined;
    return parent && isApart(t, parent, this.#knownOf(t.listId)) ? parent : undefined;
  };
  #apartKept?: ReadonlyMap<string, Task>;
  /**
   * The subtasks shown apart from their parents (`apartFrom`), with those parents: the same Map
   * while none changes, so a row asking (`upOf`) isn't worked out again on every read, as one
   * reading the view's tasks was (jwrTKxzX). Worked out only while a row asks.
   */
  readonly #apartOf = $derived.by(() => {
    const next = new Map<string, Task>();
    for (const t of this.#view.tasks.values())
      if (t.parent) {
        const parent = this.apartFrom(t);
        if (parent) next.set(t.id, parent);
      }
    return (this.#apartKept = kept(this.#apartKept, next));
  });
  /** `apartFrom` for a row: the task as the view shows it now */
  upOf = (t: Task): Task | undefined => (t.parent ? this.#apartOf.get(t.id) : undefined);
  /** The subtasks shown under a task in a list by its sections: those in its section. */
  subtasksHere = (task: Task, kids: readonly Task[]): readonly Task[] =>
    subtasksWith(task, kids, this.#knownOf(task.listId));
  /** Where a task's open subtasks in other sections are, for the line under it */
  subtasksAway = (task: Task) => {
    const kids = this.#ws.data.subtasks.get(task.id);
    const sections = kids && this.#sectionsById.get(task.listId);
    return sections ? subtasksAway(task, kids, sections) : [];
  };
  /** A row's section beside its title; none for a pinned task: it's in Pinned (FPCGJqIc). */
  sectionNameOf = (task: Pick<Task, 'section' | 'pinnedAt'>) =>
    task.section && !task.pinnedAt ? this.sectionNames.get(task.section) : undefined;
  readonly dueToday = $derived(todayTasks(this.#view, this.#nav.today));
  /**
   * The completed tasks a view of tasks offers under the filter bar's Completed, newest first
   * (oA7g6iFw): those it would show if they were open. Today: those of today's done today;
   * Anytime: all of them, as its Completed section always showed (with the older ones, cold, to
   * read in; the other views offer only the loaded ones, the last 7 days). None in a list (`listDone`),
   * in Completed and Won't do (nothing else), and in a saved filter that picks by status itself.
   */
  readonly viewDone = $derived.by<Task[] | null>(() => {
    const { list, current, today, tag, savedFilter } = this.#nav;
    if (list) return null;
    const me = app.me?.id;
    // (Each with a key naming what it picks by: a list's completed tasks are looked at again only
    // when they changed, and the same ones come back as the same array; core's Picks, jwrTKxzX.)
    if (tag) return doneTasks(this.#view, (t) => taggedWithin(t, tag), `tag\n${tagKey(tag)}`);
    if (savedFilter) {
      if ((savedFilter.rules.status ?? 'open') !== 'open') return null;
      const rules = { ...savedFilter.rules, status: 'all' as const };
      return doneTasks(
        this.#view,
        (t) => matchesFilter(t, rules, { today, me }),
        JSON.stringify(['filter', rules, today, me ?? null]),
      );
    }
    switch (current) {
      case 'today':
        return todayDone(this.#view, today);
      case 'upcoming':
        return doneTasks(this.#view, (t) => inUpcoming(t, today), `upcoming\n${today}`);
      case 'anytime':
        return doneTasks(this.#view, () => true, 'anytime');
      case 'someday':
        return doneTasks(this.#view, (t) => !!inSomeday(t, today), `someday\n${today}`);
      case 'assigned':
        return me
          ? doneTasks(this.#view, (t) => t.assignee === me && app.isMember(t.listId, me))
          : [];
      default:
        return null;
    }
  });
  readonly completed = $derived(
    this.#nav.current === 'completed' || this.#nav.current === 'wontdo'
      ? completedGroups(this.#view, this.#nav.current === 'wontdo')
      : [],
  );
  readonly tagged = $derived(this.#nav.tag ? taggedTasks(this.#view, this.#nav.tag) : []);

  readonly configKind = $derived(
    this.#nav.list
      ? 'list'
      : this.#nav.tag
        ? 'tag'
        : this.#nav.savedFilter
          ? 'filter'
          : (this.#nav.current ?? ''),
  );
  readonly configurable = $derived(
    !!this.#nav.list ||
      !!this.#nav.tag ||
      !!this.#nav.savedFilter ||
      CONFIGURABLE.includes(this.#nav.current ?? '') ||
      // The Notes view (1Gbh2nbZ): a view of notes from every list, laid out as these
      this.#nav.current === 'notes',
  );
  readonly config = $derived.by<ViewConfig>(() => {
    if (this.#nav.list) return this.#nav.look?.view ?? listDefault();
    const kind = this.configKind;
    const config = viewConfig(kind, this.viewConfigs.current[kind], this.#nav.board);
    // A smart view's board is columns: ungrouped, a column per list (Sk7dTdLv).
    return this.#nav.board && config.group === 'none' ? { ...config, group: 'list' } : config;
  });
  /**
   * Desktop: how wide the view runs (View options › Width, gjwzs0xU): a list's own on this device
   * (its look), else the view's kind's (Today, a tag, ...); Normal until chosen
   */
  readonly width = $derived<ListWidth>(
    this.#nav.list
      ? (this.#nav.looks.current[this.#nav.list.id]?.width ??
          prefs.listDefaults.current.width ??
          'normal')
      : (prefs.viewWidths.current[this.configKind] ??
          // Habits' cards want the room
          (this.configKind === 'habits' ? 'wide' : 'normal')),
  );
  /**
   * Desktop: where the view's column sits (View options › More, IcS9gLDL), chosen as `width` is;
   * Centred until chosen.
   */
  readonly align = $derived<ListAlign>(
    this.#nav.list
      ? (this.#nav.looks.current[this.#nav.list.id]?.align ??
          prefs.listDefaults.current.align ??
          'centre')
      : // Routines too, centred
        (prefs.viewAligns.current[this.configKind] ?? 'centre'),
  );
  /** What a board's cards show below their title */
  readonly cardShows = $derived<NonNullable<ViewConfig['card']>>(
    this.config.card ?? ['date', 'tags', 'people', 'counts'],
  );
  /** A board shows its tasks as cards (View options › Cards) */
  readonly boardCards = $derived(this.config.cards ?? false);
  /**
   * A board's grouping: its columns are its sections, or the groups of a date, priority or tag
   * (2kqUSXxc). A grouping a board doesn't offer (none, left from the list) is by section.
   */
  readonly boardGroup = $derived(
    !this.#nav.board
      ? null
      : !this.#nav.list
        ? this.config.group
        : BOARD_GROUPINGS.includes(this.config.group)
          ? this.config.group
          : 'section',
  );
  /**
   * A list grouped by section: its sections show as they are (tinted headings to rename, drag and
   * jump to) whatever the sorting; tasks are dragged into place only in manual order.
   */
  readonly bySection = $derived(
    !!this.#nav.list && (this.config.group === 'section' || this.boardGroup === 'section'),
  );
  /**
   * Why tasks can't be dragged in this view (their handle says so), if they can't. A list's
   * sections and a board's columns always take drops (sorted: the section changes, the place
   * doesn't); any other grouping takes drops into its groups (Drag's group mode), unless a drop
   * could change nothing: no groups and a sorting that can't take a place, or tasks of several
   * lists mixed in manual order.
   */
  readonly dragReason = $derived.by(() => {
    const { sort, group } = this.config;
    const list = this.#nav.list;
    const sorted = () => m.drag_reason_sorted({ sort: lower(sortingLabel(sort)) });
    // Sorted, a drop sets the section (and takes the neighbour's date or priority).
    if (list && (this.#nav.board || group === 'section')) return undefined;
    // (By when changed, GiCPzQ4c: a drop changes neither its group nor its place.)
    if (group === 'changed' || (group === 'none' && (sort === 'title' || sort === 'changed')))
      return sorted();
    if (!list && group === 'none' && sort === 'manual') return m.drag_reason_mixed();
    return undefined;
  });
  /** The tasks of a view that collects them from several lists. */
  readonly smartTasks = $derived.by(() => {
    const { current, today, tag, savedFilter } = this.#nav;
    return current === 'today'
      ? this.dueToday
      : current === 'upcoming'
        ? upcomingTasks(this.#view, today)
        : current === 'anytime'
          ? anytimeTasks(this.#view, today)
          : current === 'someday'
            ? somedayTasks(this.#view, today)
            : current === 'assigned'
              ? app.me
                ? assignedTasks(this.#view, app.me.id, app.isMember)
                : []
              : current === 'notes'
                ? noteTasks(this.#view)
                : tag
                  ? this.tagged
                  : savedFilter
                    ? filterTasks(this.#view, savedFilter.rules, { today, me: app.me?.id })
                    : [];
  });
  /** A view of tasks' rows: its open ones, and its completed ones too while Completed says so */
  #smartShown?: Task[];
  readonly smartShown = $derived(
    (this.#smartShown = keptItems(
      this.#smartShown,
      // (A board has no Completed section: they're in its columns.)
      (this.doneMode === 'inline' || (this.#nav.board && this.doneMode === 'section')) &&
        this.viewDone?.length
        ? [...this.smartTasks, ...this.viewDone]
        : this.smartTasks,
    )),
  );
  /** The open tasks the view shows (the tag filter bar offers their tags). */
  readonly filterable = $derived.by(() => {
    const { list } = this.#nav;
    if (!list) return this.smartTasks;
    return [...list.open, ...this.sublists.flatMap((l) => l.open)];
  });
  /**
   * The task open in place (a list's card, a board column's) with its last activity when it
   * opened: sorted by "last changed", editing it doesn't move it from under the editing; it goes
   * to its new place once it's closed. The same for a title being typed in its row (beside the
   * side panel): it moves once the field is left (RHudcbpZ). The task's own changes aren't
   * tracked, so this stays put.
   */
  readonly heldActivity = $derived.by<HeldActivity>(() => {
    const { sel } = this.#ws;
    const id = (this.#ws.shell.floatCard ? sel.selectedId : null) ?? sel.titleTyping;
    const task = id ? untrack(() => this.#view.tasks.get(id)) : undefined;
    return id && task ? { id, at: lastActivity(task), title: task.title } : null;
  });
  /** The groups last shown, to keep a task open in place where it was (`#held`) */
  #shownGroups: TaskGroup[] = [];
  /** Which view they were (another view starts afresh) */
  #shownView = '';
  readonly smartGroups = $derived.by(() => {
    const groups =
      this.configurable && !this.#nav.list && this.#nav.current === 'notes'
        ? // The Notes view: Pinned · This week · Earlier unless the options group otherwise
          arrangeNotes(this.smartShown, this.config, {
            lists: this.#view.lists,
            today: this.#nav.today,
            held: this.heldActivity,
            label: (l) => areaLabel(this.#view.lists, l),
          })
        : this.configurable && !this.#nav.list
          ? (this.#nav.current === 'today' ? arrangeToday : arrange)(
              this.smartShown,
              // (Overdue's place is a list layout's choice: the board has no control for it.)
              this.#nav.board ? { ...this.config, overdue: undefined } : this.config,
              {
                lists: this.#view.lists,
                today: this.#nav.today,
                held: this.heldActivity,
                label: (l) => areaLabel(this.#view.lists, l),
              },
            )
          : [];
    const { current, tag, savedFilter } = this.#nav;
    const view = `${current}|${tag ?? ''}|${savedFilter?.id ?? ''}`;
    if (view !== this.#shownView) this.#shownGroups = [];
    this.#shownView = view;
    // (The same groups when nothing in them changed: the rows aren't worked out again.)
    return (this.#shownGroups = keptGroups(this.#shownGroups, this.#held(groups)));
  });

  /**
   * A task open in place that no longer belongs in the view (its date removed in Today, its tag
   * in the tag's view) stays where it was, up to date, until it's closed: it doesn't vanish from
   * under the editing, and the rows around it don't jump. It leaves once the card closes.
   */
  #held(groups: TaskGroup[]): TaskGroup[] {
    const { sel, shell } = this.#ws;
    const id = shell.floatCard ? sel.selectedId : null;
    const task = id ? this.#view.tasks.get(id) : undefined;
    if (!task || task.completedAt || task.deletedAt) return groups;
    if (groups.some((g) => g.tasks.some((t) => t.id === id))) return groups;
    const was = this.#shownGroups.findIndex((g) => g.tasks.some((t) => t.id === id));
    if (was < 0) return groups;
    const before = this.#shownGroups[was]!;
    const at = before.tasks.findIndex((t) => t.id === id);
    const into = (tasks: Task[]) => {
      // After the row that was before it, if it's still there.
      const prev = before.tasks[at - 1]?.id;
      const i = prev ? tasks.findIndex((t) => t.id === prev) + 1 : 0;
      return [...tasks.slice(0, i), task, ...tasks.slice(i)];
    };
    const same = groups.findIndex((g) => g.key === before.key);
    if (same >= 0) return groups.map((g, i) => (i === same ? { ...g, tasks: into(g.tasks) } : g));
    // Its group went with it: back where it was among the others.
    const after = this.#shownGroups.slice(0, was).map((g) => g.key);
    const i = groups.findLastIndex((g) => after.includes(g.key)) + 1;
    return [...groups.slice(0, i), { ...before, tasks: [task] }, ...groups.slice(i)];
  }
  /** A list's completed tasks, without done subtasks of open tasks (shown under them). */
  readonly listDone = $derived(
    (this.#nav.list?.done ?? []).filter(
      (t) => !t.parent || !!this.#view.tasks.get(t.parent)?.completedAt,
    ),
  );
  /**
   * A list that isn't grouped by section, arranged (dropped into a group, a task takes its field:
   * Drag's group mode). A board's columns are these groups: no pinned part, and its completed
   * tasks are in its Completed column.
   */
  #listGroups?: TaskGroup[];
  readonly listGroups = $derived<TaskGroup[]>(
    (this.#listGroups = keptGroups(
      this.#listGroups,
      this.#nav.list && !this.bySection
        ? arrange(
            // Completed ones too, where they belong, while the filter bar's Completed shows them so.
            [
              ...this.#nav.list.open.filter((t) => !t.parent),
              ...(this.doneMode === 'inline' && !this.#nav.board ? this.listDone : []),
            ],
            this.config,
            {
              lists: this.#view.lists,
              today: this.#nav.today,
              held: this.heldActivity,
              unpinned: this.#nav.board,
            },
          )
        : [],
    )),
  );
  /**
   * An area's lists, in the sidebar's order (with the lists that have no area yet, in the first
   * one): its page is their tasks, a section each (docs/decisions). None in a list.
   */
  readonly sublists = $derived.by(() => {
    const list = this.#nav.list;
    if (list?.kind !== 'area') return [];
    const group = sidebarAreas(this.#view.lists).find((g) => g.key === list.id);
    return group?.lists.map((x) => x.list) ?? [];
  });
  /**
   * The completed subtasks of open tasks in the shown list and, on an area's page, in its lists:
   * shown under their parents while completed tasks show (SubtaskRows), counted by the filter
   * bar's Completed (w09tM9XK).
   */
  readonly doneSubtasks = $derived(
    (this.#nav.list ? [this.#nav.list, ...this.sublists] : []).reduce(
      (n, l) =>
        n + l.done.filter((t) => !!t.parent && !this.#view.tasks.get(t.parent)?.completedAt).length,
      0,
    ),
  );
  /**
   * Completed subtasks show under their open parents while completed tasks show (w09tM9XK): the
   * filter bar's Completed in a list, the Completed column on a board (one that hides its
   * completed tasks shows the column while the chip is on, Nd78SGCk).
   */
  get doneSubtasksShown() {
    return this.doneOpen.current;
  }
  /** Tasks of several lists show (an area's page, not on a board): each shows its list's colour. */
  readonly mixed = $derived(!this.#nav.list || (this.sublists.length > 0 && !this.#nav.board));
  #tints?: ReadonlyMap<string, string | null>;
  readonly tints = $derived(
    (this.#tints = kept(this.#tints, new Map(this.#view.lists.map((l) => [l.id, l.tint])))),
  );
  /**
   * The list's sections shown: of a shopping list only the groups with something in them, being
   * renamed or written in (`shownSections`)
   */
  readonly sections = $derived.by(() => {
    const { list } = this.#nav;
    if (!list?.shopping) return list?.sections ?? [];
    return shownSections(list, [
      this.#ws.lists.renamingSection,
      this.#ws.addBar.newCard?.section,
      ...(this.doneMode === 'inline' ? this.listDone.map((t) => t.section) : []),
    ]);
  });
  /** The list's open tasks by section ('' for none), as shown; pinned ones are above them. */
  readonly groups = $derived(
    this.#nav.list
      ? sectionGroups({ ...this.#nav.list, sections: this.sections }).map((g) => ({
          ...g,
          // A board has no pinned part: pinned tasks stay in their column.
          tasks: this.#nav.board ? g.tasks : g.tasks.filter((t) => !t.pinnedAt),
        }))
      : [],
  );
  readonly listPinned = $derived(
    this.#nav.list
      ? pinnedTasks(this.#nav.list.open.filter((t) => !t.parent || this.apartFrom(t)))
      : [],
  );
  /** A new task's start date in this view (none in lists, tags, Anytime, Someday) */
  readonly defaultStart = $derived(
    this.#nav.current === 'today'
      ? { date: this.#nav.today, time: null }
      : this.#nav.current === 'upcoming'
        ? { date: addDays(this.#nav.today, 1), time: null }
        : null,
  );

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  get #view() {
    return this.#ws.data.view;
  }
  get #nav() {
    return this.#ws.nav;
  }

  tintOf = (t: Task) => (this.mixed ? this.tints.get(t.listId) : undefined);

  setWidth = (width: ListWidth) => {
    const list = this.#nav.list;
    if (list) this.#nav.chooseLook(list.id, { width });
    else prefs.viewWidths.current = { ...prefs.viewWidths.current, [this.configKind]: width };
  };

  setAlign = (align: ListAlign) => {
    const list = this.#nav.list;
    if (list) this.#nav.chooseLook(list.id, { align });
    else prefs.viewAligns.current = { ...prefs.viewAligns.current, [this.configKind]: align };
  };

  /**
   * What the shown list chose unlike this device's defaults for lists, named (View options'
   * last line, l5egLrdw); empty elsewhere. Its layout is the list record's, not a default.
   */
  readonly changed = $derived.by(() => {
    if (!this.#nav.list) return [];
    const c = this.config;
    const d = listDefault();
    const all = ['date', 'tags', 'people', 'counts'].join();
    return [
      (c.sort !== d.sort || (c.sort !== 'manual' && c.dir !== d.dir)) && m.view_sort(),
      c.group !== d.group && m.view_group(),
      this.width !== (prefs.listDefaults.current.width ?? 'normal') && m.view_width(),
      this.align !== (prefs.listDefaults.current.align ?? 'centre') && m.view_align(),
      (c.lines ?? 2) !== (d.lines ?? 2) && m.view_title_lines(),
      !!c.notes !== !!d.notes && m.view_description(),
      (c.done ?? 'column') !== (d.done ?? 'column') && m.board_done(),
      (c.card?.join() ?? all) !== (d.card?.join() ?? all) && m.card_shows(),
      !!c.cards !== !!d.cards && m.board_cards(),
      this.#ownColumnWidth !== undefined &&
        this.#ownColumnWidth !== prefs.boardColumnWidth.current &&
        m.board_column_width(),
    ].filter((x) => typeof x === 'string');
  });

  /** The shown list back to this device's defaults (its layout stays) */
  resetLook = () => {
    const list = this.#nav.list;
    if (!list) return;
    // (Its record's view, chosen before views were per device, would show again: the defaults
    // are written over it.)
    this.#nav.chooseLook(list.id, {
      view: list.view ? listView(listDefault()) : undefined,
      width: undefined,
      align: undefined,
      columnWidth: undefined,
    });
  };

  /** The shown board's own column width, if one was chosen on this device */
  get #ownColumnWidth() {
    const list = this.#nav.list;
    return list && this.#nav.board ? this.#nav.looks.current[list.id]?.columnWidth : undefined;
  }

  /** The shown list's choices become this device's defaults for lists */
  useForNewLists = () => {
    prefs.listDefaults.current = {
      view: listView(this.config),
      width: this.width,
      align: this.align,
    };
    if (this.#ownColumnWidth !== undefined) prefs.boardColumnWidth.current = this.#ownColumnWidth;
  };

  setConfig = (changes: Partial<ViewConfig>) => {
    const list = this.#nav.list;
    if (list) this.#nav.chooseLook(list.id, { view: listView({ ...this.config, ...changes }) });
    else {
      // (From what's stored: a board's "a column per list" for an ungrouped view stays the
      // board's, its list layout still ungrouped; Sk7dTdLv.)
      // Only what's chosen is kept (over the default when read), so a default that changes later
      // reaches those who never chose (JYUtw1eS).
      const kind = this.configKind;
      const stored = storeChoices(kind, this.viewConfigs.current[kind], changes);
      this.viewConfigs.current = { ...this.viewConfigs.current, [kind]: stored };
    }
  };
}
