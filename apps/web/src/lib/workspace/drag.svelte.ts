/* eslint-disable svelte/prefer-svelte-reactivity -- Maps, Sets and Dates here are built fresh and never mutated. */
import { areaLabel } from '#lib/areas.svelte.js';
import { dragLabel } from '#lib/telemetry-span.js';
import { move as moveIds } from '@dnd-kit/helpers';
import { AutoScroller, Scroller, type DragDropManager } from '@dnd-kit/dom';
import type { DragDropProvider } from '@dnd-kit/svelte';
import type { ComponentProps } from 'svelte';
import { orderBetween, type ItemValues } from '@ensydo/kernel';
import { flushSync, tick, untrack } from 'svelte';
import {
  PINNED,
  groupSlots,
  sortTasks,
  withEmptyGroups,
  withEventDays,
  type TaskGroup,
} from '#lib/arrange.js';
import { lightPlugins } from '#lib/dnd.js';
import { tick as buzz } from '#lib/haptics.js';
import { dayInText, dayLabel } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import type { MoveDir } from '#lib/move-key.js';
import { priority as priorityOf } from '#lib/priority.js';
import { plainTitle } from '#lib/links.js';
import { slowed } from '#lib/animation-speed.js';
import { dragStarted, quickLanding } from '#lib/drag-motion.svelte.js';
import { EASE, MOTION, markGroupFold, markMoving, reducedMotion } from '#lib/motion.svelte.js';
import { reorder, type Section, type Task } from '#lib/tasks.js';
import { REST, curveOf } from '#lib/motion/runtime/plan.js';
import { play, type Playing } from '#lib/motion/runtime/play.js';
import { undoable } from '#lib/undo.js';
import {
  COMPLETE,
  DONE,
  EVENTS,
  INTO,
  NO_SECTION,
  groupKey,
  moveToEnd,
  moveToStart,
  nestTargetFor,
  besideTarget,
  crossesSections,
  keyMove,
  liftSubtask,
  intoOtherSection,
  staysNested,
  pinnedBetween,
  type DragIds,
} from './drag.js';
import {
  REFUSES_DROPS,
  adoptChanges,
  changeChips,
  dayChanges,
  groupChanges,
  type DropChip,
  type GroupDrop,
} from './group-drop.js';
import { quickDate } from './quick-edit.js';
import { putBack, undoItems } from './put-back.js';
import type { Workspace } from './workspace.svelte.js';

/** How long a finger holds a task still before letting go selects it (aflUdm3v: 1.5 s) */
export const HOLD_TO_SELECT_MS = 1500;
/** How long a task is held over Quick edit before it opens (dragging past doesn't open it) */
export const QUICK_HOLD_MS = 250;
/** Room around the open Quick edit that still counts as on it */
const QUICK_SLACK = 24;

/** The click the browser sends after a finger lets go (it would open, or unselect, the task). */
function swallowClick() {
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => removeEventListener('click', swallow, { capture: true }), 400);
}

/** Dragging tasks within and between sections, and a board's columns. */
export class Drag {
  readonly #ws!: Workspace;

  /** Task IDs per section while dragging, and until the new order is saved. */
  dragIds = $state<DragIds | null>(null);
  dragging = $state(false);
  /** Just dropped: the other tasks are still moving into place. */
  settling = $state(false);
  /** The task being dragged */
  dragSource = $state<string | null>(null);
  /** The task `dragIds` moves: the dragged one, and once dropped until it's saved */
  moved = $state<string | null>(null);
  /** The task the dragged one would become a subtask of. */
  nestTarget = $state<string | null>(null);
  /**
   * A subtask being dragged (AXXbbzD0): its parent when the drag started. It's among the tasks
   * at the top for the drag, right below the topmost task it's under; let go there, it goes out
   * of its parent.
   */
  #fromParent: string | null = null;
  /** How far the pointer moved sideways since the drag started */
  #dx = $state(0);
  /** Over Completed: let go there, it's checked off (and nothing else changes) */
  #overDone = $state(false);
  /** Section IDs in column order while a column is dragged, and until the order is saved. */
  columnIds = $state<string[] | null>(null);
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  /** A task held by a finger (touch): let go without moving, it's selected instead */
  touch = $state(false);
  /** A finger's drag is over the Cancel target (DragCancel): let go there, nothing moves. */
  overCancel = $state(false);
  /**
   * Quick edit (aflUdm3v): while a task is dragged, the bottom pill is a target. Held over it
   * (`hover`), it opens (`open`) into the common changes; `quickTarget` is the one under the
   * pointer, which a drop applies.
   */
  quick = $state<'off' | 'hover' | 'open'>('off');
  quickTarget = $state<string | null>(null);
  #quickTimer: ReturnType<typeof setTimeout> | undefined;
  /** The drag's manager, while one goes on */
  #manager: DragDropManager | null = null;
  /** Drags started (the latest one's frames go on) */
  #drags = 0;
  /** The order from before the drag, shown again while over Cancel */
  #startIds = $state<DragIds | null>(null);
  /** The sidebar's list or day under the pointer (`#listTarget`), for the preview */
  #aimed = $state<{ listId?: string; viewId?: string } | null>(null);
  /** When the drag started, and whether the finger has moved since (hold to select) */
  #startedAt = 0;
  /** The dragged task's place in its group when the drag started */
  #startIndex = -1;
  #moved = false;
  #holdTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The view is a list (or board) grouped by something other than its sections, or a view across
   * lists (TaskGroups): a drop into a group sets its field, the sorting decides where it lands.
   */
  readonly groupMode = $derived(
    this.#ws.nav.list ? !this.#ws.model.bySection : this.#ws.model.configurable,
  );
  readonly #viewGroups = $derived<TaskGroup[]>(
    this.#ws.nav.list ? this.#ws.model.listGroups : this.#ws.model.smartGroups,
  );
  /** Every group the view can drop into, the empty ones too (they show while dragging) */
  readonly #slots = $derived(
    groupSlots(this.#ws.model.config, {
      lists: this.#ws.data.view.lists,
      today: this.#ws.nav.today,
      evening: !this.#ws.nav.list && this.#ws.nav.current === 'today',
      label: (l) => areaLabel(this.#ws.data.view.lists, l),
    }),
  );
  /** The groups a grouped view shows: in the dragged order, with the empty ones while dragging. */
  readonly shownTaskGroups = $derived.by(() => {
    const groups = this.#viewGroups;
    const ids = this.dragIds;
    if (!this.groupMode || !ids) return groups;
    const byId = new Map(groups.flatMap((g) => g.tasks).map((t) => [t.id, t]));
    return withEmptyGroups(groups, this.#slots)
      .filter((g) => !g.empty || this.dragging || ids[g.key]?.length)
      .map((g) =>
        g.key === PINNED || !ids[g.key]
          ? g
          : {
              ...g,
              // Shown only for the drag: a thin, muted heading (not the one it came out of), full
              // once the task is in it, so the drop changes nothing there.
              ghost: !!g.empty && !ids[g.key]!.length,
              tasks: [
                ...ids[g.key]!.flatMap((id) => byId.get(id) ?? []),
                ...g.tasks.filter((t) => t.completedAt),
              ],
              // The group it was dragged out of stays to drop on, while dragging.
              empty: g.empty || (this.dragging && !ids[g.key]!.length),
            },
      );
  });

  /** Today's events, or Upcoming's for the week, by day; none on other pages */
  readonly #events = $derived.by(() => {
    const { nav, calendars } = this.#ws;
    if (nav.list || (nav.current !== 'today' && nav.current !== 'upcoming')) return [];
    return calendars.schedule(nav.today, nav.current === 'today' ? 1 : 7);
  });
  /**
   * By date, each day's events are in its group: in Upcoming (6zRmgfRH) and on both pages' boards
   * (aANPPMy5). Today's list has them above its groups, whatever the grouping.
   */
  readonly #byDay = $derived(
    this.#ws.model.config.group === 'due' &&
      (this.#ws.nav.board || this.#ws.nav.current === 'upcoming'),
  );
  readonly #eventDays = $derived(this.#byDay ? this.#events : []);
  /** A board not by date: the days with events, which get a column before the others */
  readonly schedule = $derived(this.#ws.nav.board && !this.#byDay ? this.#events : []);
  /** The board of a view of tasks from several lists has events, in whichever column */
  readonly boardEvents = $derived(!!this.#ws.nav.board && this.#events.length > 0);
  /** What a view of tasks from several lists shows: `shownTaskGroups`, with their days' events */
  readonly shownSmartGroups = $derived(
    withEventDays(this.shownTaskGroups, this.#eventDays, this.#ws.nav.today),
  );

  /** Several selected tasks are dragged together (the others are out of the list meanwhile). */
  readonly many = $derived(this.dragging && !!this.dragSource && this.#withOthers(this.dragSource));
  /** Dragging `id` takes the other selected tasks along (not for a subtask: it goes alone) */
  #withOthers(id: string) {
    const { picked } = this.#ws.sel;
    return picked.has(id) && picked.size > 1 && !this.#ws.data.view.tasks.get(id)?.parent;
  }

  /** The tasks the drag order has: a subtask in it shows there, not under its parent. */
  readonly placed = $derived(new Set(Object.values(this.dragIds ?? {}).flat()));

  /**
   * The row `task` is drawn in: the topmost task it's under (itself for a task at the top), up to
   * one in another section than its parent, which is a row of its own there.
   */
  #topOf(task: Task) {
    const tasks = this.#ws.data.view.tasks;
    let top = task;
    while (top.parent && tasks.get(top.parent) && !this.#ws.model.apartFrom(top))
      top = tasks.get(top.parent)!;
    return top;
  }

  /**
   * A subtask can be dragged out of its parent (AXXbbzD0): in a list by its sections or a board,
   * when the task it's under is an open one of this list.
   */
  canDragOut = (task: Task) => {
    const list = this.#list;
    if (!list || this.groupMode || task.completedAt || task.listId !== list.id) return false;
    const top = this.#topOf(task);
    return top !== task && !top.completedAt && top.listId === list.id;
  };

  /**
   * What letting go here would change (rUfbJOtm), shown under the dragged copy: the group's
   * field, the value taken from the neighbour, a section, a list, a parent. Nothing for a new
   * place alone, over Cancel or Quick edit (that shows its own).
   */
  readonly dropPreview = $derived.by((): DropChip[] => {
    const id = this.dragSource;
    const ids = this.dragIds;
    const start = this.#startIds;
    if (!this.dragging || !id || this.columnIds || this.overCancel || this.quick !== 'off')
      return [];
    const ws = this.#ws;
    const task = ws.data.view.tasks.get(id);
    if (!task) return [];
    const { today } = ws.nav;
    const names = {
      list: (l: string) => ws.data.view.lists.find((x) => x.id === l)?.name || m.untitled(),
      section: (s: string | null) =>
        s ? ws.model.sectionNames.get(s) || m.untitled() : m.no_section(),
    };
    const aimed = this.#aimed;
    if (aimed?.viewId) {
      const date = quickDate(aimed.viewId, today);
      return date === undefined ? [] : changeChips(task, dayChanges(task, date), today, names);
    }
    if (aimed?.listId) return changeChips(task, {}, today, names, aimed.listId);
    if (
      this.#fromParent &&
      !this.nestTarget &&
      !this.#overDone &&
      ids &&
      !staysNested(start, ids, id, this.#dx) &&
      !intoOtherSection(start, ids, id)
    ) {
      const parent = ws.data.view.tasks.get(this.#fromParent);
      return [
        {
          kind: 'parent',
          text: m.toast_unnested({ parent: plainTitle(parent?.title ?? '') || m.untitled() }),
        },
      ];
    }
    if (this.nestTarget && this.nestTarget !== this.#fromParent) {
      const parent = ws.data.view.tasks.get(this.nestTarget);
      return [
        {
          kind: 'parent',
          text: m.drag_subtask_of({ parent: plainTitle(parent?.title ?? '') || m.untitled() }),
        },
      ];
    }
    if (!ids || !start) return [];
    if (this.groupMode) {
      const plan = this.#groupPlan(task, ids, start);
      return plan ? changeChips(task, plan.changes, today, names, plan.drop.toList) : [];
    }
    const keyOf = (all: DragIds) => Object.keys(all).find((k) => all[k]!.includes(id));
    const key = keyOf(ids);
    const from = keyOf(start);
    if (!key || !from || key === DONE) return [];
    // Into Pinned: pinned, its section as it was; out of it: unpinned, into the section.
    if (key === PINNED)
      return changeChips(task, from === PINNED ? {} : { pinnedAt: 'now' }, today, names);
    const changes: Partial<ItemValues> =
      key !== from
        ? {
            ...(from === PINNED ? { pinnedAt: null } : {}),
            ...(key !== (task.section ?? NO_SECTION)
              ? { section: key === NO_SECTION ? null : key }
              : {}),
          }
        : {};
    // Into another section only the section changes (P5T0rBpB); within one, sorted by date or
    // priority, a new place takes the neighbour's value.
    if (ws.model.config.sort !== 'manual' && !this.many && key === from) {
      const list = ids[key]!;
      const at = list.indexOf(id);
      if (this.#startIndex !== at) {
        const neighbour = ws.data.view.tasks.get(list[at - 1] ?? list[at + 1] ?? '');
        const config = { ...ws.model.config, group: 'none' as const };
        Object.assign(
          changes,
          adoptChanges(task, changes, neighbour, config, today, 'all').changes,
        );
      }
    }
    return changeChips(task, changes, today, names);
  });

  readonly shownGroups = $derived.by(() => {
    const { groups, listDone } = this.#ws.model;
    if (!this.dragIds) return groups;
    const byId = new Map([...(this.#list?.open ?? []), ...listDone].map((t) => [t.id, t]));
    return groups.map((g) => ({
      ...g,
      tasks: (this.dragIds![groupKey(g)] ?? []).flatMap((id) => byId.get(id) ?? []),
    }));
  });
  /** On a board, "No section" only shows while tasks are in it (or there are no sections). */
  readonly boardGroups = $derived(
    !this.#list?.sections.length || this.#ws.model.groups[0]?.tasks.length
      ? this.shownGroups
      : this.shownGroups.filter((g) => g.section),
  );
  readonly shownDone = $derived.by(() => {
    const { listDone } = this.#ws.model;
    if (!this.dragIds?.[DONE]) return listDone;
    const byId = new Map([...(this.#list?.open ?? []), ...listDone].map((t) => [t.id, t]));
    return this.dragIds[DONE].flatMap((id) => byId.get(id) ?? []);
  });
  readonly columnOrder = $derived(this.columnIds ?? (this.#list?.sections ?? []).map((s) => s.id));
  #byColumn = <G extends { section: Section | null }>(gs: G[]) =>
    gs.toSorted(
      (a, b) =>
        (a.section ? this.columnOrder.indexOf(a.section.id) : -1) -
        (b.section ? this.columnOrder.indexOf(b.section.id) : -1),
    );
  readonly orderedBoardGroups = $derived(this.#byColumn(this.boardGroups));
  /** A list's sections, in the order they're dragged into */
  readonly orderedGroups = $derived(this.#byColumn(this.shownGroups));
  /** A section is dragged in a list: every section shows folded meanwhile. */
  readonly sectionDrag = $derived(this.dragging && !!this.columnIds && !this.#ws.nav.board);

  constructor(ws: Workspace) {
    this.#ws = ws;
  }

  /** Starts the effects; called once every part of the workspace exists. */
  init() {
    const ws = this.#ws;
    $effect(() => {
      const now = (this.#list?.sections ?? []).map((s) => s.id).join();
      if (this.columnIds && !this.dragging && now === this.columnIds.join()) this.columnIds = null;
    });
    // Saved: the list now has the dragged order (or changed under us), so show it as it is.
    $effect(() => {
      const now = JSON.stringify(this.#idsOf(ws.model.groups));
      // (The last pinned task dragged out: Pinned is gone from the list's, empty in the dragged.)
      const { [PINNED]: pinned, ...rest } = this.dragIds ?? {};
      const was = pinned && !pinned.length ? rest : this.dragIds;
      if (this.dragIds && !this.dragging && now === JSON.stringify(was)) this.dragIds = null;
    });
    // Another list or view: a drop's order never carries over (its groups showed empty there).
    $effect(() => {
      void ws.nav.current;
      untrack(() => {
        if (this.dragIds && !this.dragging) this.dragIds = null;
      });
    });
  }

  /** Drags begun and ended: a drop's write that lands after the next drag began leaves it alone */
  #drops = 0;

  get #list() {
    return this.#ws.nav.list;
  }

  #idsOf(gs: { section: Section | null; tasks: Task[] }[]): DragIds {
    if (this.groupMode)
      return Object.fromEntries(
        withEmptyGroups(this.#viewGroups, this.#slots)
          .filter((g) => g.key !== PINNED)
          .map((g) => [g.key, g.tasks.filter((t) => !t.completedAt).map((t) => t.id)]),
      );
    // Sorted, the rows show in that order (the drop takes a value, not a place: `#droppedSorted`).
    const { sort, dir } = this.#ws.model.config;
    const shown = (ts: Task[]) =>
      sort === 'manual'
        ? ts
        : sortTasks(ts, sort, dir, this.#ws.data.view.lists, this.#ws.model.heldActivity);
    return {
      ...Object.fromEntries(gs.map((g) => [groupKey(g), shown(g.tasks).map((t) => t.id)])),
      ...this.#pinnedIds(),
      [DONE]: this.#ws.model.listDone.map((t) => t.id),
    };
  }

  /**
   * A list's Pinned part (not a board's: it has none) takes drops too (bgjdvmPv): dropped in, a
   * task is pinned, dragged out into a section, unpinned. Only while the list has pinned tasks
   * (it shows no Pinned part otherwise).
   */
  #pinnedIds(): DragIds {
    const { listPinned } = this.#ws.model;
    if (this.#ws.nav.board || !listPinned.length) return {};
    return { [PINNED]: listPinned.map((t) => t.id) };
  }

  /** The pinned tasks shown: in the dragged order while dragging (and until saved) */
  readonly shownPinned = $derived.by(() => {
    const { listPinned } = this.#ws.model;
    const ids = this.dragIds?.[PINNED];
    if (!ids) return listPinned;
    const byId = new Map((this.#list?.open ?? []).map((t) => [t.id, t]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  });
  /** Pinned shows, empty or not: while a drag that started with pinned tasks goes on */
  readonly pinnedShown = $derived(!!this.dragIds?.[PINNED] || this.#ws.model.listPinned.length > 0);

  /**
   * When a task dropped at `at` among the pinned ones `ids` was pinned, so it sorts there:
   * between its neighbours' times (the pinned ones are in the order they were pinned).
   */
  #pinnedAtFor(ids: string[], at: number): string {
    const tasks = this.#ws.data.view.tasks;
    const time = (id: string | undefined) => (id ? (tasks.get(id)?.pinnedAt ?? null) : null);
    return pinnedBetween(time(ids[at - 1]), time(ids[at + 1]), Date.now());
  }

  /** A drop into Pinned (or within it): pinned there, or back as it was (null: nothing changed) */
  #droppedPinned(id: string, ids: DragIds) {
    const list = ids[PINNED]!;
    const at = list.indexOf(id);
    const task = this.#ws.data.view.tasks.get(id);
    const was = this.#startIds?.[PINNED] ?? [];
    if (!task || (task.pinnedAt && was.indexOf(id) === at)) return void (this.dragIds = null);
    const pinnedAt = this.#pinnedAtFor(list, at);
    void this.#ws.data.updateItem(id, { pinnedAt }).catch(() => (this.dragIds = null));
  }

  /** Saves a dragged column's place: between its new neighbours. */
  #columnDropped(id: string, ids: string[]) {
    const byId = new Map((this.#list?.sections ?? []).map((s) => [s.id, s]));
    const i = ids.indexOf(id);
    if (i < 0 || ids.join() === (this.#list?.sections ?? []).map((s) => s.id).join()) {
      this.columnIds = null;
      return;
    }
    const before = byId.get(ids[i - 1] ?? '')?.order ?? null;
    const after = byId.get(ids[i + 1] ?? '')?.order ?? null;
    void this.#ws.data
      .updateSection(id, { order: orderBetween(before, after) })
      .catch(() => (this.columnIds = null));
  }

  #dropped(id: string, ids: DragIds) {
    const { groups, listDone } = this.#ws.model;
    const key = Object.keys(ids).find((k) => ids[k]!.includes(id));
    if (key === PINNED) return this.#droppedPinned(id, ids);
    // Out of Pinned: unpinned, into the section it was dropped in.
    const pinned = this.#ws.model.listPinned.find((t) => t.id === id);
    const from = pinned
      ? { tasks: [] as Task[] }
      : groups.find((g) => g.tasks.some((t) => t.id === id));
    const to = groups.find((g) => groupKey(g) === key);
    // A completed card dragged into a section: open again, where it was dropped.
    if (to && listDone.some((t) => t.id === id)) {
      const updates = reorder(to.tasks, id, ids[key!]!.indexOf(id));
      const own = updates.find((u) => u.id === id);
      markMoving(id);
      const writes = [
        ...updates
          .filter((u) => u.id !== id)
          .map((u) => ({ id: u.id, changes: { order: u.order } })),
        {
          id,
          changes: {
            section: key === NO_SECTION ? null : key,
            ...(own ? { order: own.order } : {}),
            completedAt: null,
          },
        },
      ];
      void this.#ws.data.updateItems(writes).catch(() => (this.dragIds = null));
      return;
    }
    if (key === undefined || !from || !to) {
      this.dragIds = null;
      return;
    }
    if (this.#ws.model.config.sort !== 'manual')
      return void this.#droppedSorted(id, ids, key, from !== to, !!pinned);
    const updates = reorder(to.tasks, id, ids[key]!.indexOf(id));
    const moved = from !== to;
    if (updates.length === 0 && !moved) {
      this.dragIds = null;
      return;
    }
    const writes: { id: string; changes: Partial<ItemValues> }[] = updates.map((u) => ({
      id: u.id,
      changes: { order: u.order },
    }));
    if (moved) {
      const section = key === NO_SECTION ? null : key;
      const own = writes.find((w) => w.id === id);
      const changes = pinned ? { section, pinnedAt: null } : { section };
      if (own) Object.assign(own.changes, changes);
      else writes.push({ id, changes });
    }
    void this.#ws.data.updateItems(writes).catch(() => (this.dragIds = null));
  }

  /**
   * A list's sections or a board's columns, sorted: dropped into another section it goes there
   * and nothing else changes (P5T0rBpB); moved within its section, sorted by date or priority, it
   * takes the value of the task above it (below at the top). Its order in the list stays
   * (rUfbJOtm).
   */
  async #droppedSorted(id: string, ids: DragIds, key: string, moved: boolean, unpin = false) {
    const ws = this.#ws;
    const task = ws.data.view.tasks.get(id);
    const list = ids[key]!;
    const at = list.indexOf(id);
    if (!task) return void (this.dragIds = null);
    const changes: Partial<ItemValues> = moved ? { section: key === NO_SECTION ? null : key } : {};
    if (unpin) changes.pinnedAt = null;
    const neighbour = ws.data.view.tasks.get(list[at - 1] ?? list[at + 1] ?? '');
    // Into another section only the section changes (P5T0rBpB).
    const placeChanged = !moved && this.#startIndex !== at;
    const config = { ...ws.model.config, group: 'none' as const };
    const adopt = placeChanged
      ? adoptChanges(task, changes, neighbour, config, ws.nav.today, 'all')
      : { changes: {}, label: null };
    Object.assign(changes, adopt.changes);
    if (!Object.keys(changes).length) return void (this.dragIds = null);
    const was = Object.fromEntries(
      Object.keys(changes).map((k) => [k, task[k as keyof Task]]),
    ) as Partial<ItemValues>;
    try {
      await ws.act.change(id, changes);
    } finally {
      this.dragIds = null;
    }
    if (adopt.label) undoable(adopt.label, () => ws.act.change(id, was));
  }

  /**
   * A selected task dragged: the other selected tasks of this list move with it to the drop
   * position, into its section, keeping the order they had.
   */
  #droppedMany(id: string, ids: DragIds) {
    const { picked } = this.#ws.sel;
    const key = Object.keys(ids).find((k) => ids[k]!.includes(id));
    const byId = new Map((this.#list?.open ?? []).map((t) => [t.id, t]));
    if (!key || key === DONE || !byId.has(id)) return this.#dropped(id, ids);
    // Into Pinned, or out of it: each of them pinned there, or unpinned into the section.
    if (key === PINNED) return this.#droppedManyPinned(id, ids);
    const unpin = this.#ws.model.listPinned.some((t) => t.id === id || picked.has(t.id));
    // Sorted: they go into the section, their order stays.
    if (this.#ws.model.config.sort !== 'manual') {
      this.dragIds = null;
      const section = key === NO_SECTION ? null : key;
      const writes = [...picked].flatMap((x) =>
        byId.has(x) ? [{ id: x, changes: unpin ? { section, pinnedAt: null } : { section } }] : [],
      );
      void this.#ws.data.updateItems(writes);
      return;
    }
    // The order from before the drag (`ids` has the dragged task moved already).
    const shown = [
      ...this.#ws.model.listPinned.map((t) => t.id),
      ...this.#ws.model.groups.flatMap((g) => g.tasks.map((t) => t.id)),
    ];
    // All of them together at the drop position, in the order they had.
    const block = shown.filter((x) => x === id || (picked.has(x) && byId.has(x)));
    const others = block.filter((x) => x !== id);
    const rest = ids[key]!.filter((x) => !others.includes(x));
    const at = rest.indexOf(id);
    const before = byId.get(rest[at - 1] ?? '')?.order ?? null;
    const after = byId.get(rest[at + 1] ?? '')?.order ?? null;
    const next = { ...ids, [key]: [...rest.slice(0, at), ...block, ...rest.slice(at + 1)] };
    for (const k of Object.keys(next))
      if (k !== key) next[k] = next[k]!.filter((x) => !others.includes(x));
    this.dragIds = next;
    const section = key === NO_SECTION ? null : key;
    let prev = before;
    const updates = block.map((x) => {
      prev = orderBetween(prev, after);
      return {
        id: x,
        changes: unpin ? { order: prev, section, pinnedAt: null } : { order: prev, section },
      };
    });
    // One write, so closing the tab right after the drop never keeps only part of the move.
    void this.#ws.data.updateItems(updates).catch(() => (this.dragIds = null));
  }

  /** Selected tasks dragged into Pinned: pinned at the drop position, in the order they had */
  #droppedManyPinned(id: string, ids: DragIds) {
    const { picked } = this.#ws.sel;
    const open = new Set((this.#list?.open ?? []).filter((t) => !t.parent).map((t) => t.id));
    const shown = [
      ...this.#ws.model.listPinned.map((t) => t.id),
      ...this.#ws.model.groups.flatMap((g) => g.tasks.map((t) => t.id)),
    ];
    const block = shown.filter((x) => x === id || (picked.has(x) && open.has(x)));
    const others = block.filter((x) => x !== id);
    const rest = ids[PINNED]!.filter((x) => !others.includes(x));
    const at = rest.indexOf(id);
    const next: DragIds = {
      ...ids,
      [PINNED]: [...rest.slice(0, at), ...block, ...rest.slice(at + 1)],
    };
    for (const k of Object.keys(next))
      if (k !== PINNED) next[k] = next[k]!.filter((x) => !others.includes(x));
    this.dragIds = next;
    // Times between the neighbours', a millisecond apart.
    const first = Date.parse(this.#pinnedAtFor(rest, at));
    const after = rest[at + 1] ? this.#ws.data.view.tasks.get(rest[at + 1]!)?.pinnedAt : null;
    const room = after ? Math.max(1, (Date.parse(after) - first) / block.length) : 1;
    const writes = block.map((x, i) => ({
      id: x,
      changes: { pinnedAt: new Date(Math.round(first + i * room)).toISOString() },
    }));
    void this.#ws.data.updateItems(writes).catch(() => (this.dragIds = null));
  }

  /** Makes a task a subtask of another, after the subtasks that one has. */
  async #nest(id: string, parentId: string) {
    const { act } = this.#ws;
    const parent = this.#ws.data.view.tasks.get(parentId);
    if (!parent) return;
    const { data } = this.#ws;
    const was = data.view.tasks.get(id)?.parent ?? null;
    // (The view has the edits asked for before it: PendingChanges.)
    const last =
      act
        .descendantsDirect(parentId)
        .filter((k) => !k.completedAt)
        .map((k) => k.order)
        .sort()
        .at(-1) ?? null;
    const asked = data.updateItem(id, {
      parent: parentId,
      section: parent.section,
      order: orderBetween(last, null),
      // Subtasks aren't pinned: they show under their parent.
      pinnedAt: null,
    });
    act.unfold(parentId);
    await asked;
    undoable(
      m.toast_made_subtask({ parent: plainTitle(parent.title) || m.untitled() }),
      () => data.updateItem(id, { parent: was }),
      { short: m.undo_subtask() },
    );
  }

  /**
   * A subtask let go among the tasks at the top (AXXbbzD0): in its section, a task of its own
   * there (or pinned there); let go where it started, it stays a subtask (`staysNested`). Into
   * another section it stays a subtask too, shown there (3sjHeZGe: one rule with Move to section).
   */
  #droppedOut(task: Task, ids: DragIds, startIds: DragIds | null) {
    const id = task.id;
    const key = Object.keys(ids).find((k) => ids[k]!.includes(id));
    if (!key || key === DONE || staysNested(startIds, ids, id, this.#dx))
      return void (this.dragIds = null);
    if (intoOtherSection(startIds, ids, id)) return this.#droppedApart(task, ids, key);
    const at = ids[key]!.indexOf(id);
    const writes: { id: string; changes: Partial<ItemValues> }[] = [];
    const changes: Partial<ItemValues> = { parent: null };
    if (key === PINNED) changes.pinnedAt = this.#pinnedAtFor(ids[key]!, at);
    else {
      Object.assign(changes, { section: key === NO_SECTION ? null : key, pinnedAt: null });
      // In manual order between its new neighbours; sorted, the sorting places it.
      const to = this.#ws.model.groups.find((g) => groupKey(g) === key);
      if (to && this.#ws.model.config.sort === 'manual')
        for (const u of reorder(to.tasks, id, at))
          if (u.id === id) changes.order = u.order;
          else writes.push({ id: u.id, changes: { order: u.order } });
    }
    writes.push({ id, changes });
    const parent = this.#ws.data.view.tasks.get(task.parent ?? '');
    void this.#ws.data.updateItems(writes).then(
      () =>
        undoable(
          m.toast_unnested({ parent: plainTitle(parent?.title ?? '') || m.untitled() }),
          () =>
            this.#ws.data.updateItem(id, {
              parent: task.parent,
              section: task.section,
              order: task.order,
              pinnedAt: task.pinnedAt,
            }),
          { short: m.undo_unnested() },
        ),
      () => (this.dragIds = null),
    );
  }

  /**
   * A subtask dragged out of its parent into another section: still its subtask, a row of its
   * own there, where it was let go (in manual order); Undo, or Make it a task.
   */
  #droppedApart(task: Task, ids: DragIds, key: string) {
    const { act } = this.#ws;
    const id = task.id;
    const section = key === NO_SECTION ? null : key;
    const changes: Partial<ItemValues> = { section, pinnedAt: null };
    const writes: { id: string; changes: Partial<ItemValues> }[] = [];
    const to = this.#ws.model.groups.find((g) => groupKey(g) === key);
    if (to && this.#ws.model.config.sort === 'manual')
      for (const u of reorder(to.tasks, id, ids[key]!.indexOf(id)))
        if (u.id === id) changes.order = u.order;
        else writes.push({ id: u.id, changes: { order: u.order } });
    writes.push({ id, changes });
    const back = act.sectionsBack(task, section, { order: task.order });
    void this.#ws.data.updateItems(writes).then(
      () => act.movedApart(task, section, back),
      () => (this.dragIds = null),
    );
  }

  /** The glides `#setIds` started, by element (the runtime plays them) */
  #flips = new WeakMap<Element, Playing>();
  /** Where each of them goes (its top without the animation) */
  #flipTo = new WeakMap<Element, number>();
  /** How far each started off */
  #flipBy = new WeakMap<Element, number>();

  /**
   * A new order while dragging. In group mode the rows making room and the headings below them
   * glide there (FLIP): dnd-kit's transition moves only the rows whose place in their group
   * changed, not those a group growing above them pushes down, so it's off there.
   */
  #setIds(next: DragIds) {
    // A click each time the dragged row passes another: only when it did. Not when the rows moved
    // under a finger holding still (a banner above them, a sync): its next buzz says "let go now
    // and it's selected".
    if (
      this.touch &&
      this.dragging &&
      this.#moved &&
      JSON.stringify(next) !== JSON.stringify(this.#ids)
    )
      buzz();
    if (!this.groupMode || !this.dragIds) {
      // dnd-kit moves the rows whose place in their section changed, but not what moves with
      // them: a task's subtask rows (not sortable) jumped (DZsoMOsN), and a row into another
      // section moves the sections below when the two change size by different amounts (an empty
      // or folded one goes from its 8 px to the row's height, hbD8nKD8). They glide.
      if (!this.dragIds || this.#ws.nav.board) {
        this.#seeRows();
        return void (this.dragIds = next);
      }
      return this.#glideSections(() => (this.dragIds = next), this.#keptBy(this.dragIds, next));
    }
    // At the next frame, out of the pointer's event (the copy follows the finger meanwhile).
    const queued = this.#queued;
    this.#queued = next;
    if (queued) return;
    requestAnimationFrame(() => {
      const ids = this.#queued;
      this.#queued = null;
      if (!ids || !this.dragging || this.overCancel || this.quick !== 'off' || this.#listTarget)
        return;
      if (JSON.stringify(ids) === JSON.stringify(this.dragIds)) return;
      this.#flipAround(() => (this.dragIds = ids));
    });
  }
  /** The tasks show where they were when the drag started (over a list in the sidebar, Cancel). */
  #putBack() {
    const [now, start] = [this.dragIds, this.#startIds];
    if (
      !now ||
      !start ||
      this.groupMode ||
      this.#ws.nav.board ||
      JSON.stringify(now) === JSON.stringify(start)
    )
      return void (this.dragIds = start);
    this.#glideSections(() => (this.dragIds = start), this.#keptBy(now, start));
  }
  /** What `#glideSections` leaves to dnd-kit from `now` to `next`: the sections whose rows move */
  #keptBy(now: DragIds, next: DragIds): string[] {
    const source = this.dragSource ?? '';
    return (
      crossesSections(now, next) ?? [
        Object.keys(next).find((k) => next[k]!.includes(source)) ?? NO_SECTION,
      ]
    );
  }
  /**
   * The row the dragged task came in beside, in another group. dnd-kit reports a target only once,
   * as the pointer reaches it, so a quick drag that stopped on the row's lower half still landed
   * above it (2JC2PLrP). `onDragMove` keeps it on the pointer's side.
   */
  #cameBeside: string | null = null;
  /** `ids` with the dragged task on the pointer's side of `#cameBeside`; null: it is, or isn't over it */
  #onPointersSide(
    ids: DragIds,
    { source, target }: Pick<DragDropManager['dragOperation'], 'source' | 'target'>,
    y: number,
  ): DragIds | null {
    if (!source || !target || target.id !== this.#cameBeside) return null;
    // (Measured now: dnd-kit's own measure may be from before the rows made room, or a scroll.)
    const shape = target.refreshShape();
    return shape
      ? besideTarget(ids, String(source.id), this.#cameBeside, y > shape.center.y)
      : null;
  }
  /** The order `#setIds` puts in at the next frame */
  #queued: DragIds | null = null;
  /** The order as it is or is about to be */
  get #ids() {
    return this.#queued ?? this.dragIds;
  }

  /**
   * Runs `change` in a list with sections: the sections it moves glide to their new place (FLIP),
   * their rows with them, but not `keep` (group keys): the rows that change places in those are
   * dnd-kit's, and its glide counts their section's move (both at once took them twice as far).
   * The subtask rows in those glide too, and the completed ones in their places: dnd-kit moves
   * only the sortable rows (DZsoMOsN).
   * Laid out and started at once, in this frame.
   */
  #glideSections(change: () => void, keep: string[]) {
    const kept = keep.map((k) =>
      k === NO_SECTION
        ? ':not([data-section-id]):not([data-pinned])'
        : `[data-section-id="${CSS.escape(k)}"]`,
    );
    const not = kept.map((k) => `:not(${k})`).join('');
    // In those two, the subtask rows under each task (not the subtasks' own, inside them).
    const subtasks = kept.map(
      (k) =>
        `main [data-add-group]${k} [data-testid=subtasks]:not([data-testid=subtasks] [data-testid=subtasks])`,
    );
    const done = kept.map((k) => `main [data-add-group]${k} [data-stays-put]`);
    this.#flipAround(
      () => {
        change();
        flushSync();
      },
      // (Not Pinned, a part of its own since it has an Add a task: 7z2xztas.)
      [`main [data-add-group]:not([data-pinned])${not}`, ...subtasks, ...done].join(', '),
    );
  }

  /**
   * Runs `change`; what it moves in a grouped view glides to its new place (FLIP). On a board the
   * columns glide sideways (empty ones coming and going) and the cards up and down in them.
   * `only`: just these elements, then at once (`change` lays them out).
   */
  #flipAround(change: () => void, only?: string) {
    if (reducedMotion()) return change();
    this.#seeRows();
    // What's on the screen (or about to come onto it): the rest may jump unseen.
    const before = new Map<HTMLElement, number>();
    const board = this.#ws.nav.board;
    const axis = (el: HTMLElement) => (el.matches('[data-board-column]') ? 'x' : 'y');
    const at = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return axis(el) === 'x' ? r.left : r.top;
    };
    for (const el of document.querySelectorAll<HTMLElement>(
      only ??
        `main [data-testid=task], main [data-testid=group], main [data-testid=section], main [data-testid=no-section]${board ? ', main [data-board-column]' : ''}`,
    )) {
      // Not while something else moves it (dnd-kit's rows making room, in a list's sections).
      const own = this.#flips.get(el)?.animations ?? [];
      if (el.getAnimations().some((a) => !own.includes(a))) continue;
      const r = el.getBoundingClientRect();
      const seen =
        axis(el) === 'x'
          ? r.right > -200 && r.left < innerWidth + 200
          : r.bottom > -200 && r.top < innerHeight + 200;
      if (seen) before.set(el, at(el));
    }
    change();
    const glide = () => {
      for (const [el, from] of before) {
        if (!el.isConnected) continue;
        const running = this.#flips.get(el);
        const a = running?.animations[0];
        const live = a?.playState === 'running' ? a : undefined;
        // Where it is without the animation: its place less what's left of the animation's shift.
        const left = live ? 1 - (live.effect?.getComputedTiming().progress ?? 1) : 0;
        const placed = at(el) - left * (this.#flipBy.get(el) ?? 0);
        // Its place didn't change: what's running goes on (a new ease would start fast again).
        if (live && Math.abs(placed - this.#flipTo.get(el)!) < 1) continue;
        running?.cancel();
        const by = Math.round(from - placed);
        if (!by) continue;
        const x = axis(el) === 'x';
        const flip = play(
          el,
          {
            key: 'drag-flip',
            kind: 'move',
            from: { ...REST, tx: x ? by : 0, ty: x ? 0 : by },
            to: REST,
            duration: MOTION.move,
            delay: 0,
            curve: curveOf(EASE.out),
          },
          { name: 'drag-flip' },
        );
        this.#flips.set(el, flip);
        this.#flipTo.set(el, placed);
        this.#flipBy.set(el, by);
      }
    };
    if (only) glide();
    else void tick().then(glide);
  }

  /**
   * dnd-kit's rows making room glide from the box it last saw them at, which it updates late (a
   * throttled IntersectionObserver per row): while the list autoscrolls, a few scroll steps
   * behind, so a row stepped back 25–37 px before gliding up (lmg49uGh). Seen afresh right before
   * the order changes.
   */
  #seeRows() {
    for (const droppable of this.#manager?.registry.droppables ?? [])
      if (droppable.shape) droppable.refreshShape();
  }

  /**
   * Keeps the dragged row where it is on the screen while the empty groups show up (on a board:
   * its column, while empty columns come in before it).
   */
  #keepRow(el: Element | null | undefined) {
    if (!el) return;
    const board = this.#ws.nav.board ? this.#ws.board.boardEl : null;
    const { top, left } = el.getBoundingClientRect();
    void tick().then(() => {
      if (!el.isConnected) return;
      if (board)
        return void (board.scrollLeft += Math.round(el.getBoundingClientRect().left - left));
      const scroller = el.closest('.overflow-y-auto');
      if (!scroller) return;
      scroller.scrollTop += Math.round(el.getBoundingClientRect().top - top);
    });
  }

  /**
   * What a drop at `ids` in a grouped view would do: the group's field, and (dragged to a new
   * place) the neighbour's value or the manual order. Null: it can't go there.
   */
  #groupPlan(task: Task, ids: DragIds, startIds: DragIds) {
    const ws = this.#ws;
    const { config } = ws.model;
    const { today } = ws.nav;
    const tasks = ws.data.view.tasks;
    const id = task.id;
    const keyOf = (all: DragIds) => Object.keys(all).find((k) => all[k]!.includes(id));
    const key = keyOf(ids);
    const from = keyOf(startIds);
    if (!key || !from || (key !== from && REFUSES_DROPS.has(key))) return null;
    const label = this.#viewGroups.find((g) => g.key === key)?.label ?? '';
    const drop: GroupDrop = groupChanges(task, from, key, config.group, today, label ?? '');
    const changes = { ...drop.changes };
    const labels = [...drop.labels];
    if (this.#withOthers(id) || drop.toList)
      return { key, from, label: label ?? '', drop, changes, labels };
    const list = ids[key]!;
    const at = list.indexOf(id);
    const prev = tasks.get(list[at - 1] ?? '');
    const next = tasks.get(list[at + 1] ?? '');
    const moved = key !== from || startIds[from]!.indexOf(id) !== at;
    // Into another group only the group's field changes (P5T0rBpB): the neighbour's value only
    // for a new place within its own group.
    if (moved && key === from) {
      const adopt = adoptChanges(task, changes, prev ?? next, config, today, key);
      Object.assign(changes, adopt.changes);
      if (adopt.label && !labels.includes(adopt.label)) labels.push(adopt.label);
    }
    // Manual order: between its neighbours of the same list (others can't be ordered against).
    if (config.sort === 'manual' && moved) {
      const own = (t: Task | undefined) => (t && t.listId === task.listId ? t : undefined);
      let [before, after] = [own(prev), own(next)];
      if (config.dir === 'desc') [before, after] = [after, before];
      if (before || after)
        changes.order = orderBetween(before?.order ?? null, after?.order ?? null);
    }
    return { key, from, label: label ?? '', drop, changes, labels };
  }

  /** A task dropped in a grouped view: the group's field, its place as the sorting allows. */
  async #groupDropped(id: string, ids: DragIds, startIds: DragIds) {
    const ws = this.#ws;
    const task = ws.data.view.tasks.get(id);
    const done = () => this.#flipAround(() => (this.dragIds = null));
    const plan = task && this.#groupPlan(task, ids, startIds);
    if (!task || !plan) return done();
    const { key, from, label, drop, changes, labels } = plan;
    // (Not `many`: the drag is over by now.)
    if (this.#withOthers(id)) return this.#groupDroppedMany(drop, from, key, label);
    if (drop.toList) {
      done();
      return ws.act.move(task, drop.toList, null);
    }
    if (!Object.keys(changes).length) return done();
    const was = Object.fromEntries(
      Object.keys(changes).map((k) => [k, task[k as keyof Task]]),
    ) as Partial<ItemValues>;
    try {
      await ws.act.change(id, changes);
    } finally {
      done();
    }
    if (labels.length)
      undoable(labels.join(' · '), () => ws.act.change(id, was), {
        short: labels[0],
        line: labels.slice(1).join(' · ') || undefined,
      });
  }

  /** Several selected tasks dropped into a group: each gets the group's field. */
  async #groupDroppedMany(
    drop: { toList: string | null },
    from: string,
    key: string,
    label: string,
  ) {
    const ws = this.#ws;
    const { config } = ws.model;
    const { today } = ws.nav;
    this.dragIds = null;
    if (drop.toList) return void ws.batch.actions.onmove(drop.toList);
    const all = ws.sel.pickedTasks.filter((t) => !t.completedAt);
    const writes = all
      .map((t) => ({ t, d: groupChanges(t, from, key, config.group, today, label) }))
      .filter(({ d }) => Object.keys(d.changes).length);
    if (!writes.length) return;
    const { data } = this.#ws;
    await data.updateItems(writes.map(({ t, d }) => ({ id: t.id, changes: d.changes })));
    const back = await putBack(
      data.engine(),
      writes.map(({ t, d }) => ({
        id: t.id,
        changes: Object.fromEntries(
          Object.keys(d.changes).map((k) => [k, t[k as keyof Task]]),
        ) as Partial<ItemValues>,
      })),
    );
    const labels = writes[0]!.d.labels;
    undoable(labels.join(' · '), () => undoItems(data, back), {
      short: labels[0],
      line: labels.slice(1).join(' · ') || undefined,
    });
  }

  /** Over Quick edit (true): it lights, opens after a hold, and its target is under the pointer. */
  #aimQuick(x: number, y: number, manager: DragDropManager): boolean {
    const el = document.querySelector('[data-testid=quick-edit]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const m = this.quick === 'open' ? QUICK_SLACK : 0;
    const inside = x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
    if (!inside) {
      if (this.quick !== 'off') this.#closeQuick(manager);
      return false;
    }
    if (this.quick === 'off') {
      this.quick = 'hover';
      // The list doesn't scroll under it, and shows as it was once Quick edit opens (gliding
      // back; at once, it jumped where the rows were still making room as it scrolled).
      this.#queued = null;
      this.nestTarget = null;
      manager.registry.plugins.get(AutoScroller)?.disable();
      if (this.touch) buzz();
      this.#quickTimer = setTimeout(() => {
        if (this.quick !== 'hover') return;
        this.quick = 'open';
        const start = this.#startIds;
        if (start && JSON.stringify(start) !== JSON.stringify(this.dragIds))
          this.#flipAround(() => (this.dragIds = start));
        if (this.touch) buzz();
      }, slowed(QUICK_HOLD_MS));
    }
    // By their boxes: Quick edit takes no pointer events (the drag's pointer is the task's).
    const target = [...el.querySelectorAll<HTMLElement>('[data-quick]')].find((o) => {
      const b = o.getBoundingClientRect();
      return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    });
    this.quickTarget = this.quick === 'open' ? (target?.dataset.quick ?? null) : null;
    return true;
  }

  #closeQuick(manager: DragDropManager | null) {
    clearTimeout(this.#quickTimer);
    if (this.quick === 'off') return;
    this.quick = 'off';
    this.quickTarget = null;
    manager?.registry.plugins.get(AutoScroller)?.enable();
  }

  /** A task let go on one of Quick edit's changes (several selected: all of them). */
  async #quickDropped(task: Task, target: string) {
    const ws = this.#ws;
    const { today } = ws.nav;
    const { picked, pickedTasks } = ws.sel;
    const many = this.#withOthers(task.id);
    const date = quickDate(target, today);
    if (date !== undefined) {
      if (many) {
        await ws.batch.actions.ondue({ start: date ? { date, time: null } : null });
        return;
      }
      const changes = dayChanges(task, date);
      if (!Object.keys(changes).length) return;
      const was = Object.fromEntries(
        Object.keys(changes).map((k) => [k, task[k as keyof Task]]),
      ) as Partial<ItemValues>;
      await ws.act.change(task.id, changes);
      const day = date === null ? '' : dayLabel(date, today);
      return undoable(
        date === null ? m.drop_no_date() : m.drop_day({ day: dayInText(date, today) }),
        () => ws.act.change(task.id, was),
        date === null ? {} : { short: m.undo_moved(), line: day },
      );
    }
    if (/^p[0-3]$/.test(target)) {
      const priority = Number(target.slice(1));
      if (many) return ws.batch.actions.onpriority(priority);
      if (task.priority === priority) return;
      await ws.act.change(task.id, { priority });
      return undoable(m.drop_priority({ priority: priorityOf(priority).label() }), () =>
        ws.act.change(task.id, { priority: task.priority }),
      );
    }
    if (target.startsWith('s:')) {
      const section = target.slice(2) || null;
      if (many) return ws.batch.actions.onmove(task.listId, section);
      return ws.act.move(task, task.listId, section);
    }
    if (target.startsWith('l:')) {
      const listId = target.slice(2);
      if (many) return ws.batch.actions.onmove(listId);
      if (listId !== task.listId) return ws.act.move(task, listId, null);
      return;
    }
    if (target === 'done') {
      if (many) {
        const all = pickedTasks.filter((t) => !t.completedAt);
        picked.clear();
        return ws.act.completeAll(all);
      }
      if (!task.completedAt) return ws.act.toggle(task, true);
    }
  }

  /**
   * The sidebar's list (or Today, Tomorrow) under the pointer while a task is dragged: dropped
   * there, it moves there (gets that day).
   */
  #listTarget: HTMLElement | null = null;
  #aimList(x: number, y: number) {
    const el =
      document
        .elementsFromPoint(x, y)
        .map((e) =>
          e.closest<HTMLElement>(
            '[data-sidebar] [data-testid=list][data-list-id], [data-sidebar] [data-testid=view]:is([data-view-id=today], [data-view-id=tomorrow])',
          ),
        )
        .find(Boolean) ?? null;
    if (el === this.#listTarget) return;
    if (this.#listTarget) delete this.#listTarget.dataset.dropTarget;
    this.#listTarget = el;
    this.#aimed = el ? { listId: el.dataset.listId, viewId: el.dataset.viewId } : null;
    if (!el) return;
    // Lit (layout.css); the tasks show where they were meanwhile.
    el.dataset.dropTarget = '';
    if (this.#startIds) this.#putBack();
    this.nestTarget = null;
  }

  /** Keeps a section's heading at `y` (scrolling its list) while the sections fold. */
  #keepUnder(id: string, y: number) {
    const t0 = performance.now();
    const frame = () => {
      const heading = document.querySelector(`main [data-section-id="${CSS.escape(id)}"]`);
      const scroller = heading?.closest('.overflow-y-auto');
      if (!heading || !scroller) return;
      const r = heading.getBoundingClientRect();
      const by = r.top + r.height / 2 - y;
      scroller.scrollTop += Math.round(by);
      // As long as the sections fold (their duration, slowed with them).
      const ms = reducedMotion() ? 0 : slowed(MOTION.move) + 60;
      if (performance.now() - t0 < ms) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /**
   * dnd-kit autoscrolls a step on a 10 ms timer, taken at the next frame: on a busy page the
   * timers came late, and the list stood still every other frame, then stepped 10 px (lmg49uGh).
   * Here a step every frame while the drag lasts (with the timer's, still one a frame: dnd-kit
   * takes a step once per frame however often it's asked).
   */
  #scrollEachFrame(manager: DragDropManager) {
    const drag = ++this.#drags;
    const frame = () => {
      if (drag !== this.#drags || this.#manager !== manager) return;
      const auto = manager.registry.plugins.get(AutoScroller);
      if (auto && !auto.disabled) manager.registry.plugins.get(Scroller)?.scroll();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /**
   * The groups a key can move `id` into, by their keys, as shown: top to bottom, or left to right.
   * Only what's on the page (a drag brings up the empty ones, a key would send the task out of
   * sight), and nothing folded. Grouped by list, only its own: another list has other readers and
   * another key, which is for the menu's Move to.
   */
  #keyOrder(id: string): string[] {
    const { nav, model, lists } = this.#ws;
    const folded = (key: string) => !nav.board && lists.collapsed.current.includes(key);
    if (this.groupMode) {
      const { group } = model.config;
      const of = nav.list?.id ?? model.configKind;
      return (nav.list ? this.#viewGroups : this.shownSmartGroups)
        .filter((g) =>
          group === 'list'
            ? g.tasks.some((t) => t.id === id)
            : g.label === null || !folded(`${of}:${group}:${g.key}`),
        )
        .map((g) => g.key);
    }
    const groups = nav.board ? this.orderedBoardGroups : this.orderedGroups;
    return [
      PINNED,
      ...groups.filter((g) => !g.section || !folded(g.section.id)).map((g) => groupKey(g)),
    ];
  }

  /**
   * A task moved with the keyboard (lib/keys-only), saved as the same move made by dragging. Where
   * it is afterwards: its place there among the tasks shown, and the group's name if it's another
   * one; null: it stayed. 'many': it's one of several selected, which keys don't move.
   */
  moveByKey = async (
    id: string,
    dir: MoveDir,
  ): Promise<{ n: number; count: number; group: string | null } | 'many' | null> => {
    const { model, data, nav, filter } = this.#ws;
    if (this.#withOthers(id)) return 'many';
    if (this.dragging || this.dragIds) return null;
    const ids = this.#idsOf(model.groups);
    const next = keyMove(ids, this.#keyOrder(id), id, dir, {
      board: nav.board,
      sorted: model.config.sort !== 'manual',
      hides: filter.hides,
    });
    if (!next) return null;
    const placeIn = (all: DragIds) => {
      const key = Object.keys(all).find((k) => all[k]!.includes(id));
      return key === undefined ? null : { key, at: all[key]!.indexOf(id) };
    };
    const was = placeIn(ids)!;
    const drop = ++this.#drops;
    this.moved = id;
    this.dragIds = next;
    this.#startIds = ids;
    this.#startIndex = was.at;
    if (this.groupMode) await this.#groupDropped(id, next, ids);
    else this.#dropped(id, next);
    if (drop !== this.#drops) return null;
    this.#startIds = null;
    await data.landed();
    // (As after a drag: what was saved shows, also where that isn't the order asked for.)
    if (drop === this.#drops && !this.dragging) this.dragIds = null;
    const now = placeIn(this.#idsOf(model.groups));
    if (!now || (now.key === was.key && now.at === was.at)) return null;
    const section = model.groups.find((g) => groupKey(g) === now.key)?.section;
    const name = this.groupMode
      ? this.#viewGroups.find((g) => g.key === now.key)?.label
      : section
        ? section.name || m.untitled()
        : m.no_section();
    const seen = this.#idsOf(model.groups)[now.key]!.filter((x) => x === id || !filter.hides(x));
    return {
      n: seen.indexOf(id) + 1,
      count: seen.length,
      group: now.key === was.key ? null : (name ?? null),
    };
  };

  /** Dragging tasks within and between sections, in the list and on the board. */

  readonly dnd: ComponentProps<typeof DragDropProvider> = {
    plugins: lightPlugins,
    onDragStart: (e, manager) => {
      dragLabel(e.operation.source?.type === 'column' ? 'drag-section' : 'drag-row', true);
      this.#manager = manager;
      manager.registry.plugins.get(AutoScroller)?.enable();
      this.#scrollEachFrame(manager);
      this.dragging = true;
      this.#drops++;
      dragStarted();
      const id = e.operation.source?.id;
      this.dragSource = typeof id === 'string' ? id : null;
      this.moved = this.dragSource;
      this.overCancel = false;
      this.#cameBeside = null;
      if (e.operation.source?.type === 'column') {
        this.columnIds = [...this.columnOrder];
        if (!this.#ws.nav.board && typeof id === 'string') {
          // The sections fold (their rows slide away), and the dragged one's heading stays
          // under the pointer as everything above it shrinks.
          markGroupFold();
          const y = (e.operation.activatorEvent as PointerEvent | null)?.clientY;
          if (y !== undefined) this.#keepUnder(id, y);
        }
      } else {
        let ids = this.#idsOf(this.#ws.model.groups);
        // Several selected tasks go as one: the others fold away until they're dropped.
        const { picked } = this.#ws.sel;
        if (this.dragSource && this.#withOthers(this.dragSource)) {
          const others = (x: string) => x !== this.dragSource && picked.has(x);
          ids = Object.fromEntries(
            Object.entries(ids).map(([k, v]) => [k, k === DONE ? v : v.filter((x) => !others(x))]),
          );
        }
        // A subtask: among the tasks at the top, below the one it's under (its sibling rows
        // below it glide up as it leaves them).
        // (One in another section than its parent is a row there already, and so is every one
        // that can be dragged in a grouped view, by its own day: dragged like any. Lifted out
        // there, it was in two groups at once, and its group's key became its section: 6na68HLl.)
        const sub = this.dragSource ? this.#ws.data.view.tasks.get(this.dragSource) : undefined;
        this.#fromParent =
          sub?.parent && !this.groupMode && !this.#ws.model.apartFrom(sub) ? sub.parent : null;
        this.#dx = 0;
        this.#overDone = false;
        if (sub && this.#fromParent) {
          ids = liftSubtask(ids, sub.id, this.#topOf(sub).id);
          const lifted = ids;
          this.#flipAround(() => {
            this.dragIds = lifted;
            flushSync();
          }, 'main [data-testid=task]');
        }
        this.dragIds = ids;
        this.#startIds = ids;
        const src = this.dragSource;
        this.#startIndex = src
          ? (Object.values(ids)
              .find((v) => v.includes(src))
              ?.indexOf(src) ?? -1)
          : -1;
      }
      // A finger: it's on it now (it lifts, see DragPreview).
      this.touch = (e.operation.activatorEvent as PointerEvent | null)?.pointerType === 'touch';
      this.#startedAt = performance.now();
      this.#moved = false;
      clearTimeout(this.#holdTimer);
      if (this.touch) {
        buzz();
        // Held still long enough: letting go now selects it, which a second buzz says.
        this.#holdTimer = setTimeout(() => {
          if (this.dragging && !this.#moved) buzz();
        }, HOLD_TO_SELECT_MS - 250);
      }
      // The empty groups show up: the dragged row stays where it is on the screen.
      if (this.groupMode && e.operation.source?.type !== 'column')
        this.#keepRow(e.operation.source?.element);
    },
    onDragOver: (e) => {
      if (this.#listTarget) return;
      if (e.operation.source?.type === 'column') {
        if (this.columnIds) this.columnIds = moveIds(this.columnIds, e);
        return;
      }
      const dragIds = this.#ids;
      this.#cameBeside = null;
      if (!dragIds || this.overCancel || this.quick !== 'off') return;
      const target = String(e.operation.target?.id ?? '');
      const source = e.operation.source?.id;
      this.#overDone = target === COMPLETE || this.#ws.model.listDone.some((t) => t.id === target);
      // Over Completed: it stays where it was until dropped (and checked off).
      if (target === COMPLETE) return;
      // Below a board column, or in a section's free space: to the end of that section.
      const into = ['below:', EVENTS, INTO].find((p) => target.startsWith(p));
      if (into && typeof source === 'string') {
        const key = target.slice(into.length);
        // A grouped view: over a group's heading, it goes to the group's top.
        const first = this.groupMode
          ? document.querySelector(
              `main [data-group-drop="${CSS.escape(key)}"] [data-testid=task]:not([data-task-id="${CSS.escape(source)}"])`,
            )
          : null;
        if (first && e.operation.position.current.y < first.getBoundingClientRect().top) {
          if (dragIds[key]?.[0] === source) return;
          this.#setIds(moveToStart(dragIds, key, source));
          return;
        }
        if (dragIds[key]?.at(-1) === source) return;
        this.#setIds(moveToEnd(dragIds, key, source));
        return;
      }
      // Over a subtask (one can be dragged out, so they're sortable): nothing moves for it.
      if (
        target &&
        this.#ws.data.view.tasks.get(target)?.parent &&
        !Object.values(dragIds).some((ids) => ids.includes(target))
      )
        return;
      let next = moveIds(dragIds, e);
      // Overdue and pinned take no drops (other than from where it came).
      if (this.groupMode && typeof source === 'string') {
        const to = Object.keys(next).find((k) => next[k]!.includes(source));
        const from = Object.keys(this.#startIds ?? {}).find((k) =>
          this.#startIds![k]!.includes(source),
        );
        if (to && to !== from && REFUSES_DROPS.has(to)) return;
      }
      // Open tasks aren't completed by dropping them among the completed ones.
      if (
        typeof source === 'string' &&
        next[DONE]?.includes(source) &&
        !dragIds[DONE]?.includes(source)
      )
        return;
      const groupOf = (ids: DragIds) =>
        Object.keys(ids).find((k) => ids[k]!.includes(String(source)));
      if (groupOf(next) !== groupOf(dragIds)) {
        this.#cameBeside = target;
        // By the pointer from the start (dnd-kit goes by the middle of what's dragged).
        next = this.#onPointersSide(next, e.operation, e.operation.position.current.y) ?? next;
      }
      this.#setIds(next);
    },
    onDragMove: (e, manager) => {
      const { initial } = e.operation.position;
      // Where the pointer moved to: the operation's position is still the one before this move,
      // so a pointer that stops on a target would never count as on it.
      const current = e.to ?? e.operation.position.current;
      if (!this.#moved && Math.hypot(current.x - initial.x, current.y - initial.y) >= 8)
        this.#moved = true;
      this.#dx = current.x - initial.x;
      this.#ws.board.edgeScroll(current.x);
      const id = e.operation.source?.id;
      if (e.operation.source?.type === 'column') return;
      if (this.touch && this.quick !== 'open') {
        const r = document.querySelector('[data-testid=drag-cancel]')?.getBoundingClientRect();
        const over =
          !!r &&
          current.x >= r.left &&
          current.x <= r.right &&
          current.y >= r.top &&
          current.y <= r.bottom;
        if (over !== this.overCancel) {
          this.overCancel = over;
          // Over Cancel: everything shows where it was.
          if (over) {
            this.#putBack();
            this.nestTarget = null;
            buzz();
          }
        }
        if (over) return;
      }
      if (this.#aimQuick(current.x, current.y, manager)) return;
      this.#aimList(current.x, current.y);
      if (this.#listTarget) return;
      const beside = this.#ids && this.#onPointersSide(this.#ids, e.operation, current.y);
      if (beside) this.#setIds(beside);
      this.nestTarget =
        typeof id === 'string' && !this.groupMode
          ? nestTargetFor(
              this.dragIds,
              id,
              current.x - initial.x,
              this.#ws.nav.board,
              this.#withOthers(id),
            )
          : null;
    },
    onDragEnd: (e) => {
      dragLabel(e.canceled ? 'drag-cancel' : 'drop', false);
      // The empty groups go, the task takes its place: what that moves glides there.
      // So does the list put back as it was, let go over Quick edit.
      if ((this.groupMode || this.quick !== 'off') && e.operation.source?.type !== 'column')
        return this.#flipAround(() => this.#dragEnd(e));
      // A section list: let go in a folded section, the row folds away with it (and an empty
      // one drops the drag's room): the sections below glide up.
      const id = e.operation.source?.id;
      const into = Object.entries(this.dragIds ?? {}).find(([, ids]) => ids.includes(String(id)));
      if (e.operation.source?.type !== 'column' && !this.#ws.nav.board && !this.groupMode)
        return this.#glideSections(
          () => this.#dragEnd(e),
          // (Canceled, it goes back into the section it came from: that one's rows move too.)
          e.canceled && this.dragIds && this.#startIds
            ? this.#keptBy(this.dragIds, this.#startIds)
            : into
              ? [into[0]]
              : [],
        );
      this.#dragEnd(e);
    },
  };

  #dragEnd(e: Parameters<NonNullable<ComponentProps<typeof DragDropProvider>['onDragEnd']>>[0]) {
    // Let go over Quick edit: the change under the pointer, if any; nothing moves in the list.
    const quick = this.quick === 'off' ? null : this.quick === 'open' ? this.quickTarget : '';
    // (Where the copy is seen, shrunk over Quick edit: closing it grows the copy back at once.)
    if (quick !== null)
      quickLanding.seen = document.querySelector('.drag-lift')?.getBoundingClientRect() ?? null;
    // (Autoscrolling stays off till the next drag: on now, with the pointer at the bottom edge,
    // it would scroll once more as the drag ends.)
    this.#closeQuick(null);
    // An order still waiting for its frame counts.
    if (this.#queued && !this.overCancel && quick === null && !this.#listTarget)
      this.dragIds = this.#queued;
    this.#queued = null;
    this.#ws.board.edgeScroll(null);
    this.dragging = false;
    this.#manager = null;
    const { current, initial } = e.operation.position;
    clearTimeout(this.#holdTimer);
    // A finger let go without moving: nothing moved. Held still long enough, it's selected.
    const still = this.touch && Math.hypot(current.x - initial.x, current.y - initial.y) < 8;
    const held = still && performance.now() - this.#startedAt >= HOLD_TO_SELECT_MS - 250;
    const canceled = e.canceled || this.overCancel || still || quick !== null;
    this.touch = false;
    this.overCancel = false;
    const startIds = this.#startIds;
    this.#startIds = null;
    const fromParent = this.#fromParent;
    this.#fromParent = null;
    const toList = this.#listTarget?.dataset.listId;
    const toDay = this.#listTarget?.dataset.viewId;
    if (this.#listTarget) delete this.#listTarget.dataset.dropTarget;
    this.#listTarget = null;
    this.#aimed = null;
    if (e.operation.source?.type === 'column') {
      const id = e.operation.source.id;
      if (!this.#ws.nav.board) markGroupFold();
      if (canceled || !this.columnIds || typeof id !== 'string') this.columnIds = null;
      else this.#columnDropped(id, this.columnIds);
      return;
    }
    this.settling = true;
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => (this.settling = false), 400);
    const id = e.operation.source?.id;
    this.dragSource = null;
    const target = this.nestTarget;
    this.nestTarget = null;
    const over = String(e.operation.target?.id ?? '');
    const task = typeof id === 'string' ? this.#ws.data.view.tasks.get(id) : undefined;
    if (held && !e.canceled && task) {
      this.#ws.sel.hold(task.id);
      swallowClick();
    } else if (still && !(e.canceled && e.nativeEvent?.type === 'pointerup')) swallowClick();
    // (Lifted and let go: nothing, not even opening it. Cancelled by the finger's lift: it was a
    // tap, dnd.ts `wasTap`, whose click opens it.)
    // Once the copy is back on its row, as if the change were made there.
    if (quick && task && !e.canceled)
      setTimeout(
        () => void this.#quickDropped(task, quick),
        reducedMotion() ? 0 : slowed(MOTION.move) + 40,
      );
    if (canceled || !this.dragIds || typeof id !== 'string') this.dragIds = null;
    else if (toDay && task) {
      // Dropped on Today or Tomorrow in the sidebar: that day (as Quick edit's).
      this.dragIds = null;
      void this.#quickDropped(task, toDay);
    } else if (toList && task) {
      // Dropped on a list in the sidebar: moved there (the whole selection, if it's in it).
      this.dragIds = null;
      if (this.#withOthers(id)) void this.#ws.batch.actions.onmove(toList);
      else if (toList !== task.listId) void this.#ws.act.move(task, toList, null);
    } else if (
      task &&
      !task.completedAt &&
      (over === COMPLETE || this.#ws.model.listDone.some((t) => t.id === over))
    ) {
      // Dropped on Completed: checked off, as with its checkbox (Undo in the toast).
      this.dragIds = null;
      const { picked, pickedTasks } = this.#ws.sel;
      if (this.#withOthers(id)) {
        // The whole selection is checked off.
        const all = pickedTasks.filter((t) => !t.completedAt);
        picked.clear();
        void this.#ws.act.completeAll(all);
      } else void this.#ws.act.toggle(task, true);
    } else if (target) {
      this.dragIds = null;
      // Dragged right under the task it's a subtask of already: it stays as it was.
      if (target !== fromParent) void this.#nest(id, target);
    } else if (fromParent && task) this.#droppedOut(task, this.dragIds, startIds);
    else if (this.groupMode) void this.#groupDropped(id, this.dragIds, startIds ?? {});
    else if (this.#withOthers(id)) this.#droppedMany(id, this.dragIds);
    else this.#dropped(id, this.dragIds);
    // Once the drop's write has landed, the list shows what was saved, also when that isn't the
    // dragged order (tasks pinned at the same time, a sorted list, a task synced in meanwhile).
    // Waiting for the two to match, the dragged order stayed for good: the list froze and others
    // showed empty. The match above stays the quick way out.
    const drop = ++this.#drops;
    void this.#ws.data.landed().then(() => {
      if (drop === this.#drops && !this.dragging && this.dragIds) this.dragIds = null;
    });
  }
}
