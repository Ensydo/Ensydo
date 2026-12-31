<script lang="ts">
  import { sidebarGliding } from '#lib/chrome-motion.svelte.js';
  import { fontScale } from '#lib/font-scale.js';
  import { overlaySource } from '#lib/workspace/drag.js';
  import EmptyState from './EmptyState.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { REST, curveOf } from '#lib/motion/runtime/plan.js';
  import { ownerOf, play } from '#lib/motion/runtime/play.js';
  import { EASE, MOTION, foldBlock, reducedMotion } from '#lib/motion.svelte.js';
  import { m } from '#lib/i18n.js';
  import { primeKeyboard, releaseKeyboard } from '#lib/keyboard.svelte.js';
  import { dragLabel } from '#lib/telemetry-span.js';
  import Plus from '@lucide/svelte/icons/plus';
  import Eye from '@lucide/svelte/icons/eye';
  import UserRoundGroup from '@lucide/svelte/icons/user-round-group';
  import UsersRound from '@lucide/svelte/icons/users-round';
  import {
    cardLabel,
    dropTarget,
    groupKey,
    groupRoutines,
    NO_CATEGORY as NONE,
    ONLY_ME,
    SHARED_WITH_ME,
    stillThere,
    WITH_PEOPLE,
    type RoutinesGroupBy,
  } from '#lib/routine-groups.js';
  import {
    createHabitCategory,
    deleteHabitCategory,
    orderBetween,
    updateHabit,
    updateHabitCategory,
    type SyncEngine,
  } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { SectionIcon } from '#lib/section-icon.js';
  import type { Habit, HabitCategory, List } from '#lib/tasks.js';
  import { undoable } from '#lib/undo.js';
  import { cn } from '#lib/utils.js';
  import HabitCard from './HabitCard.svelte';
  import type { RoutineLabelOf } from '#lib/routine-groups.js';
  import ListHabitRow from './ListHabitRow.svelte';
  import AddRow from './AddRow.svelte';
  import { yearWeeksFor } from '#lib/routine-view.js';
  import ListIcon from './ListIcon.svelte';
  import Lock from '@lucide/svelte/icons/lock';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { tip } from '#lib/tip.js';
  import SharedFaces from './SharedFaces.svelte';
  import Archive from '@lucide/svelte/icons/archive';
  import { sidebarAreas } from '#lib/areas.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SectionHeader from './SectionHeader.svelte';
  import { habitIcon, type HabitsView } from '#lib/habits.js';
  import { daysPan, maxShift, tableDays } from '#lib/routines-days.js';
  import HabitTable from './HabitTable.svelte';
  import HabitCategoryDrop from './HabitCategoryDrop.svelte';
  import HabitNoCategoryDrop from './HabitNoCategoryDrop.svelte';
  import SortableColumn from './SortableColumn.svelte';
  import SortableHabit from './SortableHabit.svelte';
  import { DragDropProvider, DragOverlay } from '@dnd-kit/svelte';
  import { lightPlugins } from '#lib/dnd.js';
  import { move } from '@dnd-kit/helpers';
  import { dragStarted, landOnRow, liftCopy } from '#lib/drag-motion.svelte.js';
  import type { ComponentProps } from 'svelte';
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { remPx } from '#lib/root-style.js';
  /** (The dragged one's id, kept after the drop ends: TcKGcpAc) */
  const habitSource = overlaySource();

  /**
   * The Habits page, the overview of all habits: a card per habit with its history; a click opens
   * the details beside the cards (desktop) or in a sheet (phones, HabitLayer's). Grouped by the
   * user's own categories by default (docs/decisions/2026-12-04-routines-filed-by-your-
   * categories.md), shared or not: those without one first, then each category under its heading
   * (like a list's sections: fold, rename, move, delete), then Shared with me (routines others
   * shared, until the user drags them into a category). Dragged, a routine only changes its
   * category, never its list. Grouped by list (View options): Only me, each real list, Shared with
   * people (the lists made for a routine); a routine dragged into another list moves there
   * (NATTSBKu, after asking when that changes who sees it: HabitUi.dropInto). Categories are
   * dragged by their heading, while they all show folded. Archived habits are folded away at the
   * bottom.
   */
  let {
    habits,
    archived,
    categories,
    today,
    phone,
    mode,
    run,
  }: {
    habits: Habit[];
    archived: Habit[];
    /** By order */
    categories: HabitCategory[];
    today: string;
    phone: boolean;
    mode: HabitsView;
    /** Runs a local edit (after the ones before it) */
    run: (fn: (engine: SyncEngine) => Promise<unknown>) => Promise<unknown>;
  } = $props();

  /** The drop target above the first category: no category (grouped by category) */
  const NO_CATEGORY_DROP = 'habit-no-category';
  let showArchived = $state(false);
  /** The category whose name is being typed (a new one) */
  let renaming = $state<string | null>(null);
  /**
   * While a habit is dragged: each group's habits by its key (routine-groups.ts: a category's ID,
   * '' none, `shared`; or `mine`, `list:<id>`, `people`) as they'll be when it's dropped; while a
   * category is dragged, the categories' order (`cat:<id>`, their drag IDs). Kept after the drop
   * until the saved order is read back (`hold`).
   */
  let habitIds = $state<Record<string, string[]> | null>(null);
  let categoryIds = $state<string[] | null>(null);
  let dragging = $state<'habit' | 'category' | null>(null);
  /** The habit being dragged */
  let source = $state<string | null>(null);
  const byId = $derived(new Map(habits.map((h) => [h.id, h])));
  /**
   * The habit a drag or a held order knows as `id`: moved into another list meanwhile, it's a new
   * one, which goes by the old ID until the order is let go (its card stays the same card).
   */
  const at = (id: string): Habit | undefined => {
    const now = byId.get(id) ?? byId.get(ui.now(id));
    return now && now.id !== id ? { ...now, id } : now;
  };
  /**
   * The groups that had habits as the drag started: their grids stay while it lasts, also when
   * the dragged habit leaves one empty. Folding out, the grid kept the habit's old card (and its
   * sortable) a while beside the new one in the other category: under load, dnd-kit then took
   * the old category's heading for the target and the habit went back (JoBpLIVZ).
   */
  let heldGrids = $state<ReadonlySet<string>>(new Set());
  /** The drops whose orders are held, one per kind: a newer drag of the same kind takes over */
  const holding: Record<'habit' | 'category', { save: Promise<unknown> } | null> = {
    habit: null,
    category: null,
  };
  /** The order as the drag started, and the drop it was still held for (`goBack`) */
  let started: { ids: Record<string, string[]> | string[]; save?: Promise<unknown> } | null = null;
  const ws = getWorkspace();
  const ui = ws.habits;
  /** The habit whose details are open (in the panel beside the cards; phones: HabitLayer's sheet) */
  const selectedId = $derived(ui.openId);
  /** A click on a card opens it, or closes it again (desktop) */
  /** (A card held where it was dropped may have the ID it had before its move, `at`) */
  const isOpen = (id: string) => !!selectedId && ui.now(selectedId) === ui.now(id);
  const select = (id: string) => (isOpen(id) && !phone ? (ui.openId = null) : ui.show(id));
  /**
   * Grouped by the user's own categories (shared or not; Shared with me for routines others
   * shared, not filed yet) or by list: Only me, each real list, Shared with people (2026-12-04)
   */
  const by = $derived<RoutinesGroupBy>(prefs.routinesGroupBy.current);
  const byCategory = $derived(by === 'category');
  /** The real lists in their areas' order, as the sidebar has them */
  const areaLists = $derived(
    sidebarAreas(ws.data.view.lists).flatMap((g) =>
      g.lists.filter((x) => !x.list.inbox && !x.list.archivedAt),
    ),
  );
  /** What the sidebar's quick filters leave: the kinds shown, Relevant today */
  const passing = $derived(habits.filter((h) => ui.passes(h, today)));
  /**
   * As the sidebar's lists and categories leave them. Someone else's routines this user only
   * watches (6p0xZrPZ) are among them, as any shared with them: under Shared with me until filed in
   * a category (grouped by list, under Shared with people), shown with no check.
   */
  const placed = $derived(passing.filter((h) => ui.placed(h)));
  const lists = $derived(areaLists.filter((x) => ui.shown(`list:${x.list.id}`)).map((x) => x.list));
  const shownCats = $derived(categories.filter((c) => ui.shown(`cat:${c.id}`)));
  const facts = ui.facts;
  const savedIds = (): Record<string, string[]> =>
    groupRoutines(placed, by, {
      categories: shownCats.map((c) => c.id),
      lists: lists.map((l) => l.id),
      ...facts,
    });
  const ids = $derived(
    habitIds && (dragging || stillThere(habitIds, { has: (id) => !!at(id) }))
      ? habitIds
      : savedIds(),
  );
  const inGroup = (key: string) => (ids[key] ?? []).flatMap((id) => at(id) ?? []);
  const shownCategories = $derived(
    categoryIds
      ? categoryIds.flatMap((id) => shownCats.find((c) => `cat:${c.id}` === id) ?? [])
      : shownCats,
  );
  type Group =
    | { key: string; kind: 'none' | 'shared' | 'mine' | 'people'; habits: Habit[] }
    | { key: string; kind: 'category'; category: HabitCategory; habits: Habit[] }
    | { key: string; kind: 'list'; list: List; habits: Habit[] };
  /** The page's groups in order, each with its habits (empty ones too: `has` says which show) */
  const groups = $derived.by((): Group[] =>
    byCategory
      ? [
          { key: NONE, kind: 'none', habits: inGroup(NONE) },
          ...shownCategories.map((c) => ({
            key: c.id,
            kind: 'category' as const,
            category: c,
            habits: inGroup(c.id),
          })),
          { key: SHARED_WITH_ME, kind: 'shared', habits: inGroup(SHARED_WITH_ME) },
        ]
      : [
          { key: ONLY_ME, kind: 'mine', habits: inGroup(ONLY_ME) },
          ...lists.map((l) => ({
            key: `list:${l.id}`,
            kind: 'list' as const,
            list: l,
            habits: inGroup(`list:${l.id}`),
          })),
          { key: WITH_PEOPLE, kind: 'people', habits: inGroup(WITH_PEOPLE) },
        ],
  );
  /**
   * A group shows: a category always (its heading, to drag routines onto), the others once they
   * have routines, or while a drag that began with some lasts (JoBpLIVZ)
   */
  const has = (g: Group) => g.kind === 'category' || g.habits.length > 0 || heldGrids.has(g.key);
  /**
   * Headings for the groups other than categories: once any group besides the user's own (none,
   * Only me) shows, so a list's, Shared with me's or Shared with people's routines are always
   * under their heading, even with none of the user's own left
   */
  const headed = $derived(groups.some((g) => g.kind !== 'none' && g.kind !== 'mine' && has(g)));
  /**
   * Everything with habits is switched off, or the filters leave none of the places shown (a
   * kind off, Relevant today): the page says so instead of "No routines yet"
   */
  const allHidden = $derived(
    ui.keys.length > 0 &&
      (ui.keys.every((k) => !ui.shown(k)) || (habits.length > 0 && !placed.length)),
  );
  const listName = (l: List) => areaLists.find((x) => x.list.id === l.id)?.name || l.name;
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name || m.untitled();
  /**
   * A card's small label: grouped by category the real list it's in, grouped by list its category
   */
  const labelOf = (h: Habit): RoutineLabelOf | undefined => {
    const l = cardLabel(by, h, { ...facts, categoryName });
    if (!l) return undefined;
    if ('category' in l) return { name: l.category };
    const list = ws.data.view.lists.find((x) => x.id === l.list);
    return list ? { name: listName(list) || m.untitled(), list } : undefined;
  };

  /** Groups folded by their heading: categories (their IDs) and the others (their keys) */
  const foldedKey = (key: string) => prefs.habitCategoriesFolded.current.includes(key);
  const toggleKey = (key: string) => {
    const all = prefs.habitCategoriesFolded.current;
    prefs.habitCategoriesFolded.current = all.includes(key)
      ? all.filter((id) => id !== key)
      : [...all, key];
  };
  /**
   * Dropped: the order shows as dropped until `save` ends (stored and read back, or failed), then
   * as it's saved. Not until the data changes: a change from before the drop, read back just after
   * it, put the routine back where it was for a moment (AGvzrtMO).
   */
  function hold(kind: 'habit' | 'category', save: Promise<unknown>) {
    const drop = (holding[kind] = { save });
    void save.finally(() => {
      if (holding[kind] === drop) letGo(kind);
    });
  }
  /**
   * A drag that changed nothing: the order as it started, still held when that was a drop's that's
   * being saved (where it was before that drop is not where it's going)
   */
  function goBack(kind: 'habit' | 'category') {
    const { ids, save } = started ?? {};
    if (!ids || !save) return letGo(kind);
    if (Array.isArray(ids)) categoryIds = ids;
    else habitIds = ids;
    hold(kind, save);
  }
  /** This kind's order shows as saved; the other's may still be held by its own drop */
  function letGo(kind: 'habit' | 'category') {
    holding[kind] = null;
    if (kind === 'habit') habitIds = null;
    else categoryIds = null;
  }

  /** The group a drag is over: a group's heading (its key), or one of its habits */
  const groupAt = (to: unknown, now: Record<string, string[]>) =>
    typeof to !== 'string'
      ? undefined
      : to in now
        ? to
        : Object.keys(now).find((k) => now[k]!.includes(to));

  const dnd: ComponentProps<typeof DragDropProvider> = {
    // (Without dnd-kit's Accessibility: it made every card and row a button around its buttons)
    plugins: lightPlugins,
    onDragStart: (e) => {
      dragLabel('habit-drag', true);
      dragStarted();
      if (e.operation.source?.type === 'column') {
        dragging = 'category';
        categoryIds = shownCategories.map((c) => `cat:${c.id}`);
        started = { ids: categoryIds, save: holding.category?.save };
        holding.category = null;
      } else {
        dragging = 'habit';
        source = String(e.operation.source?.id);
        // (As it shows: a drop still being saved is where it was dropped)
        habitIds = ids;
        started = { ids: habitIds, save: holding.habit?.save };
        holding.habit = null;
        heldGrids = new Set(Object.keys(habitIds).filter((k) => habitIds![k]!.length));
      }
    },
    onDragOver: (e) => {
      const to = e.operation.target?.id;
      if (dragging === 'habit' && habitIds) {
        const id = String(e.operation.source?.id);
        const h = at(id);
        // Above the first category: out of all of them, to the top.
        const key = to === NO_CATEGORY_DROP ? NONE : groupAt(to, habitIds);
        // Nowhere it can go (Shared with people grouped by list; the user's own into Shared with
        // me): it stays where it is
        if (!h || key === undefined || !dropTarget(by, key, ui.asGoing(h), facts)) return;
        if (to === NO_CATEGORY_DROP) {
          if (habitIds[NONE]?.[0] === id) return;
          const rest = Object.entries(habitIds).map(([k, v]) => [k, v.filter((x) => x !== id)]);
          habitIds = {
            ...Object.fromEntries(rest),
            [NONE]: [id, ...(habitIds[NONE] ?? [])].filter((x, i, a) => a.indexOf(x) === i),
          };
          return;
        }
        habitIds = move(habitIds, e);
      } else if (dragging === 'category' && categoryIds) categoryIds = move(categoryIds, e);
    },
    onDragEnd: (e) => {
      dragLabel(e.canceled ? 'drag-cancel' : 'drop', false);
      const was = dragging;
      dragging = null;
      source = null;
      heldGrids = new Set();
      const id = e.operation.source?.id;
      if (e.canceled || typeof id !== 'string') {
        if (was) goBack(was);
        return;
      }
      if (was === 'habit' && habitIds) dropHabit(id, habitIds);
      else if (was === 'category' && categoryIds) dropCategory(id.slice(4), categoryIds);
    },
  };

  function dropHabit(id: string, ids: Record<string, string[]>) {
    const key = Object.keys(ids).find((k) => ids[k]!.includes(id));
    const now = at(id);
    // From where the drops before this one put it, not from where it's still saved
    const h = now && ui.asGoing(now);
    const to = key === undefined || !h ? null : dropTarget(by, key, h, facts);
    if (key === undefined || !h || !to || JSON.stringify(ids) === JSON.stringify(started?.ids)) {
      goBack('habit');
      return;
    }
    const going = (id: string) => {
      const x = byId.get(ui.now(id));
      return x && ui.asGoing(x);
    };
    const list = ids[key]!;
    const i = list.indexOf(id);
    let [before, after] = [going(list[i - 1] ?? ''), going(list[i + 1] ?? '')];
    // Filtered (a kind off, Relevant today): routines not shown may sit between the shown ones, so
    // it goes right after its shown neighbour among all of the group's, or else right before one
    const all = habits
      .map(ui.asGoing)
      .filter((x) => x.id !== ui.now(id) && groupKey(by, x, facts) === key)
      .sort((x, y) => (x.order < y.order ? -1 : x.order > y.order ? 1 : 0));
    if (before) after = all[all.findIndex((x) => x.id === before!.id) + 1];
    else if (after) before = all[all.findIndex((x) => x.id === after!.id) - 1];
    const order = orderBetween(before?.order ?? null, after?.order ?? null);
    if (to !== 'order' && 'listId' in to) {
      // Grouped by list, into another list or out of one: a move (a new routine there). While it
      // asks first, the routine shows where it was.
      const moved = ui.dropInto(h, to.listId, { order, category: h.category });
      if (moved) hold('habit', moved);
      else letGo('habit');
      return;
    }
    // Grouped by category: only the user's own category, never its list.
    const place = to === 'order' ? { order } : { order, category: to.category };
    hold(
      'habit',
      ui.going(
        id,
        place,
        run((e) => updateHabit(e, id, place)),
      ),
    );
  }

  function dropCategory(id: string, ids: string[]) {
    const i = ids.indexOf(`cat:${id}`);
    const find = (at: number) => categories.find((c) => `cat:${c.id}` === ids[at]);
    if (i < 0 || ids.join() === String(started?.ids)) {
      goBack('category');
      return;
    }
    const order = orderBetween(find(i - 1)?.order ?? null, find(i + 1)?.order ?? null);
    hold(
      'category',
      run((e) => updateHabitCategory(e, id, { order })),
    );
  }

  /** The copy lifts once and stays lifted (liftCopy), as a task's does (DragPreview) */
  const lift = liftCopy;

  /** Folded, or all of them while a category is dragged */
  const folded = (c: HabitCategory) =>
    dragging === 'category' || prefs.habitCategoriesFolded.current.includes(c.id);
  function toggle(c: HabitCategory) {
    const all = prefs.habitCategoriesFolded.current;
    prefs.habitCategoriesFolded.current = all.includes(c.id)
      ? all.filter((id) => id !== c.id)
      : [...all, c.id];
  }
  const selected = $derived(ui.open);

  /**
   * The details panel coming or going, or habits making room for one being dragged: the cards
   * (rows in Table) take their new places at once and glide there from where they were (one
   * system for both: dnd-kit's own transition restarted when a card went into another category).
   * Interrupted (the next place while one is under way), a card glides on from where it's seen;
   * one whose place didn't change keeps its glide (started anew, it stood still for a frame: the
   * order flips back and forth as a habit is dragged across, rJNXoPhD).
   * The panel is uncovered or covered by a clip from its edge, and going, it's lifted out of the
   * layout where it was.
   */
  const layout = $derived(
    JSON.stringify([!!selected, groups.map((g) => g.habits.map((h) => h.id))]),
  );
  let gridEl = $state<HTMLElement>();
  const cards = () =>
    gridEl ? [...gridEl.querySelectorAll<HTMLElement>('[data-habit-grid] > [data-habit-id]')] : [];
  let cardsWere: Map<string, DOMRect> | null = null;
  /** The cards as they were: a habit dragged into another category is a new card there */
  let cardsThen = new Set<HTMLElement>();
  /** The place in the layout (transforms aside) each card's glide is going to */
  const aims = new WeakMap<HTMLElement, string>();
  const place = (card: HTMLElement) => `${card.offsetLeft} ${card.offsetTop} ${card.offsetWidth}`;
  $effect.pre(() => {
    void layout;
    const all = cards();
    cardsThen = new Set(all);
    cardsWere = new Map(all.map((c) => [c.dataset.habitId!, c.getBoundingClientRect()]));
  });
  /**
   * Each card glides from where it was (`were`) to its place now; one gliding to the same place
   * keeps its glide.
   */
  function glideFrom(were: Map<string, DOMRect>, duration: number, curve: string) {
    for (const card of cards()) {
      const r = were.get(card.dataset.habitId!);
      if (!r) continue;
      // The dragged habit's new card in another category (its placeholder) shows at its place at
      // once: dnd-kit places its copy from where it measures that card, so a glide from its old
      // place threw the copy off the pointer by the distance (habit-drag-out, 25Owtfdu).
      if (card.dataset.habitId === source && !cardsThen.has(card)) continue;
      const was = ownerOf(card);
      const gliding = was?.track.key === 'habit-flip' ? was : undefined;
      const running = gliding?.playing.animations.some((a) => a.playState === 'running');
      if (running && aims.get(card) === place(card)) continue;
      gliding?.playing.cancel();
      const now = card.getBoundingClientRect();
      const [dx, dy] = [r.left - now.left, r.top - now.top];
      // The grid's columns narrow or widen with the panel: the width too, by a scale from the left.
      const sx = now.width ? r.width / now.width : 1;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(r.width - now.width) < 0.5) continue;
      aims.set(card, place(card));
      const scales = Math.abs(sx - 1) > 0.001;
      if (scales) card.style.transformOrigin = 'left top';
      // By `translate`, onto what holds it there: one owner, the runtime's (an added glide played
      // on the main thread, where it stood still on a busy frame, a6V0YwV6).
      play(
        card,
        {
          key: 'habit-flip',
          kind: 'move',
          from: { ...REST, tx: dx, ty: dy, sx: scales ? sx : 1 },
          to: REST,
          duration,
          delay: 0,
          curve: curveOf(curve),
        },
        { via: 'translate', onto: true, name: 'habit-flip' },
      );
    }
  }
  $effect(() => {
    void layout;
    const were = cardsWere;
    cardsWere = null;
    // (Measured before they glide: with their glides on, they'd be measured where they come
    // from, and the next resize glided them from there, b67UPNpV)
    seen = measured();
    if (were && !reducedMotion()) glideFrom(were, MOTION.move, EASE.out);
  });

  /**
   * The column widening or narrowing as the details panel goes or comes (the islands' layout
   * moves it a frame after the panel changes): the cards glide to their new places with the
   * page's sheet, its duration and curve (redesign.css: --motion-panel, in-out), not a frame
   * ahead of it (the close looked staggered: cards jumped, the panel faded, the sheet glided).
   * The same as the sidebar folds or comes out (the column wider or narrower, its edge gliding
   * with the sidebar's). Places are kept from the last layout against the grid, which carries
   * the scroll and the pane's own glide: measured in the window, a place taken while the pane
   * glided (the sidebar folding) was where the pane began, and the next fold glided the cards
   * from there while the page went the other way (b67UPNpV).
   */
  let seen: Map<string, DOMRect> | null = null;
  const measured = () => {
    const at = gridEl?.getBoundingClientRect();
    return new Map(
      cards().map((c) => {
        const r = c.getBoundingClientRect();
        return [
          c.dataset.habitId!,
          new DOMRect(r.x - (at?.x ?? 0), r.y - (at?.y ?? 0), r.width, r.height),
        ];
      }),
    );
  };
  $effect(() => {
    const grid = gridEl;
    if (!grid) return;
    let width = grid.offsetWidth;
    // Only for the details panel coming or going: the page's own first layout (coming here from
    // another view, the column put in its place) shows as it is, still
    // (switching to Routines played a settling animation; it must be static)
    const born = performance.now();
    const ro = new ResizeObserver(() => {
      if (grid.offsetWidth === width) return;
      width = grid.offsetWidth;
      const was = seen;
      seen = measured();
      // (And the sidebar folding or coming out, whose sheet's edge they keep to, b67UPNpV)
      const panel =
        !!grid.ownerDocument.querySelector('[data-testid=detail-panel]') || sidebarGliding();
      if (!was || !panel || performance.now() - born < 600 || reducedMotion() || dragging) return;
      // (In the window: from where the grid is drawn now)
      const at = grid.getBoundingClientRect();
      const were = new Map(
        [...was].map(([id, r]) => [id, new DOMRect(r.x + at.x, r.y + at.y, r.width, r.height)]),
      );
      glideFrom(were, MOTION.panel, EASE.inOut);
    });
    ro.observe(grid);
    return () => ro.disconnect();
  });

  const checkin = ui.checkin;
  /** Phones, Month: two cards side by side, smaller */
  const dense = $derived(phone && mode === 'month');
  /** Phones' month cards side by side; past 1.3× the phone's font size, one a row, so their
   *  names aren't cut (sxMMh4jY; other modes' cards grow with the font: the grid below). */
  const denseColumns = fontScale() > 1.3 ? 1 : 2;

  /** The page's width: the table shows as many days as fit beside the names (5 to 14) */
  let pageWidth = $state(0);
  /**
   * The page's width, read as it's put on the page (before the cards' first frame) and after each
   * resize: Year's cards are built at the weeks that fit at once (yearWeeks), not built, measured
   * and built again
   */
  const measureWidth: Attachment<HTMLElement> = (el) => {
    pageWidth = el.clientWidth;
    const ro = new ResizeObserver(() => (pageWidth = el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  };
  const rem = remPx;
  /**
   * Year: the weeks each card's grid shows, from the page's width: the grid's columns (at least
   * 22rem, a 0.5rem gap) and a card's padding (0.75rem each side); 0 until the width is known
   */
  const yearWeeks = $derived.by(() => {
    if (!pageWidth) return 0;
    const r = rem();
    const [min, gap] = [22 * r, 0.5 * r];
    const cols = Math.max(1, Math.floor((pageWidth + gap) / (min + gap)));
    const card = (pageWidth - (cols - 1) * gap) / cols;
    return Math.min(53, yearWeeksFor(card - 1.5 * r));
  });
  /**
   * Table: its days (the View options' Days: Auto as many as fit, else that many) and how many of
   * them fit; more scroll sideways (`shift`, px towards earlier days; PPEBEJPI)
   */
  const table = $derived(tableDays(prefs.routinesDays.current, pageWidth, rem()));
  const tableMax = $derived(maxShift(table, rem()));
  let shift = $state(0);
  // Another choice starts at today again; a wider page keeps what's still in reach
  $effect.pre(() => {
    void prefs.routinesDays.current;
    shift = 0;
  });
  $effect.pre(() => {
    if (shift > tableMax) shift = tableMax;
  });
  const pan = daysPan(
    () => ({ shift, max: mode === 'table' ? tableMax : 0 }),
    (x) => (shift = x),
  );

  async function addCategory() {
    // Phones: the keyboard opens only for a field focused in the tap; the new category's name
    // field comes once it's saved (YwdvASCZ: no keyboard came).
    const primed = phone;
    if (primed) primeKeyboard();
    const order = orderBetween(categories.at(-1)?.order ?? null, null);
    const id = await run((e) => createHabitCategory(e, { name: m.habit_category(), order }));
    if (typeof id === 'string') renaming = id;
    // Its name field has the focus (SectionHeader): the page resizes for the keyboard again, so
    // the field at the page's end stays above it (primeKeyboard made it overlay the page).
    if (primed) void tick().then(() => queueMicrotask(releaseKeyboard));
  }

  /** Up or down past the next category shown (the sidebar may hide some) */
  function moveCategory(c: HabitCategory, dir: -1 | 1) {
    const cs = shownCats;
    const i = cs.findIndex((x) => x.id === c.id);
    const [before, after] = dir < 0 ? [cs[i - 2], cs[i - 1]] : [cs[i + 1], cs[i + 2]];
    const order = orderBetween(before?.order ?? null, after?.order ?? null);
    void run((e) => updateHabitCategory(e, c.id, { order }));
  }

  function removeCategory(c: HabitCategory) {
    void run((e) => deleteHabitCategory(e, c.id));
    undoable(
      m.toast_habit_category_deleted(),
      () => run((e) => updateHabitCategory(e, c.id, { deletedAt: null })),
      { short: m.undo_category_deleted(), line: m.undo_category_routines_stay() },
    );
  }
</script>

{#snippet habitCards(hs: Habit[], group: string)}
  {#if mode === 'table'}
    <HabitTable
      habits={hs}
      {today}
      days={table.days}
      shown={table.shown}
      header={false}
      selectedId={phone ? null : (hs.find((h) => isOpen(h.id))?.id ?? null)}
      {group}
      {source}
      {labelOf}
      onselect={select}
      oncheckin={checkin}
      onadd={(id, date) => (ui.ask = { kind: 'add', id, date })}
      ontoday={(h) => ui.tap(h, today)}
    />
  {:else if mode === 'compact'}
    <!-- The rows habits have beside tasks (lists, Today): the same check, swipes and details. Not dragged: Table and the cards are. -->
    <ul data-habit-grid data-routine-group={group} data-testid="habit-rows">
      {#each hs as h (h.id)}
        <ListHabitRow
          habit={h}
          {today}
          list={null}
          open={isOpen(h.id) && !phone}
          onopen={() => select(h.id)}
        />
      {/each}
    </ul>
  {:else}
    <div
      data-habit-grid
      data-routine-group={group}
      data-dense={dense || undefined}
      class={cn(
        'grid',
        'gap-2',
        mode === 'year'
          ? 'grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))]'
          : 'grid-cols-[repeat(auto-fill,minmax(min(100%,calc(16rem*var(--font-scale,1))),1fr))]',
      )}
      style:grid-template-columns={dense ? `repeat(${denseColumns}, minmax(0, 1fr))` : undefined}
    >
      {#each hs as h, j (h.id)}
        <SortableHabit id={h.id} index={j} {group} {source}>
          {#snippet children(drag, placeholder)}
            <HabitCard
              habit={h}
              {today}
              {mode}
              {dense}
              {yearWeeks}
              selected={isOpen(h.id) && !phone}
              {drag}
              {placeholder}
              label={labelOf(h)}
              onselect={() => select(h.id)}
              oncheckin={(date, c) => checkin(h.id, date, c)}
              ontap={() => ui.tap(h, today)}
              onadd={() => (ui.ask = { kind: 'add', id: h.id, date: today })}
            />
          {/snippet}
        </SortableHabit>
      {/each}
    </div>
  {/if}
{/snippet}

<!-- "Add a routine" at a group's end (desktop), as a list's sections have it (AddRow: the group
     under the pointer's, else the routines without a category's; always keeping its room). A folded
     category has it too, and unfolds for the new routine. -->
{#snippet addRow(label: string | undefined, fallback: boolean, onopen: () => void)}
  {#if !phone}<AddRow {label} {fallback} text={m.habit_add_row()} {onopen} />{/if}
{/snippet}

{#snippet categoryGroup(
  g: Extract<Group, { kind: 'category' }>,
  i: number,
  handle?: Attachment<HTMLElement>,
)}
  {@const c = g.category}
  <!-- (A category shown without routines: + let go under its heading adds one there, YwdvASCZ) -->
  <div
    data-add-group
    data-routine-empty={(g.habits.length || heldGrids.has(g.key)) && !folded(c) ? undefined : c.id}
  >
    <HabitCategoryDrop id={c.id}>
      {#snippet children(drop)}
        <SectionHeader
          section={{ id: c.id, listId: '', name: c.name, order: c.order }}
          count={g.habits.length}
          collapsed={folded(c)}
          bind:renaming={
            () => renaming === c.id,
            (on) => {
              renaming = on ? c.id : renaming === c.id ? null : renaming;
            }
          }
          labels={{
            name: m.habit_category_name(),
            menu: m.habit_category_menu(),
            remove: m.habit_delete_category(),
            add: (name) => m.habit_add_to_category({ name }),
            count: (count) => m.habit_count({ count }),
          }}
          ontoggle={() => toggle(c)}
          onrename={(name) => void run((e) => updateHabitCategory(e, c.id, { name }))}
          ondelete={() => removeCategory(c)}
          onmove={(dir) => moveCategory(c, dir)}
          canmove={[i > 0, i < shownCategories.length - 1]}
          {handle}
          {drop}
          onadd={phone
            ? undefined
            : () => {
                ui.create(null, c.id);
              }}
        />
      {/snippet}
    </HabitCategoryDrop>
    {#if (g.habits.length || heldGrids.has(g.key)) && !folded(c)}
      <div class="pb-2" in:foldBlock out:foldBlock>
        {@render habitCards(g.habits, g.key)}
      </div>
    {/if}
    {@render addRow(m.habit_add_to_category({ name: c.name || m.untitled() }), false, () => {
      if (prefs.habitCategoriesFolded.current.includes(c.id)) toggle(c);
      ui.create(null, c.id);
    })}
  </div>
{/snippet}

<!-- Any group but a category's: its heading (once another group shows; none for the routines
     without a category, above the categories), its cards, Add a routine -->
{#snippet otherGroup(g: Exclude<Group, { kind: 'category' }>)}
  {@const heading = headed && g.kind !== 'none'}
  {@const closed = heading && foldedKey(g.key)}
  {@const name =
    g.kind === 'list'
      ? listName(g.list)
      : g.kind === 'mine'
        ? m.habit_only_me()
        : g.kind === 'shared'
          ? m.routines_shared_with_me()
          : m.routines_shared_with_people()}
  <section
    data-testid={g.kind === 'list' ? 'habits-list-group' : `habits-group-${g.kind}`}
    data-add-group
  >
    {#if heading}
      {#snippet share()}
        {#if g.kind === 'list'}
          <!-- Who the list's routines are shared with, and Share for its people (FuAHxeXh) -->
          {@const label = m.share_title({ name: g.list.name || m.untitled() })}
          <Button
            variant="muted"
            size="sm"
            class="gap-1.5 px-1.5"
            aria-label={label}
            {...tip(label)}
            data-testid="habits-list-share"
            onclick={() => ws.lists.share(g.list)}
          >
            <SharedFaces
              listId={g.list.id}
              label={false}
              class="space-x-0.5"
              avatarClass="size-section-icon"
            />
            <UserPlus class="size-section-mark" />
          </Button>
        {/if}
      {/snippet}
      <!-- A routine dropped on it goes there (NATTSBKu; grouped by category, only its category) -->
      <HabitCategoryDrop id={g.key}>
        {#snippet children(drop)}
          <SectionHeader
            action={g.kind === 'list' ? share : undefined}
            section={null}
            label={name || m.untitled()}
            list={g.kind === 'list' ? g.list : undefined}
            icon={g.kind === 'mine'
              ? Lock
              : g.kind === 'shared'
                ? UserRoundGroup
                : g.kind === 'people'
                  ? UsersRound
                  : undefined}
            count={g.habits.length}
            collapsed={closed}
            ontoggle={() => toggleKey(g.key)}
            onadd={phone || (g.kind !== 'list' && g.kind !== 'mine')
              ? undefined
              : () => ui.create(g.kind === 'list' ? g.list.id : null)}
            testid={g.kind === 'list'
              ? 'habits-list-heading'
              : g.kind === 'mine'
                ? 'habits-only-me'
                : `habits-${g.kind}-heading`}
            {drop}
          />
        {/snippet}
      </HabitCategoryDrop>
    {/if}
    {#if !closed}
      <div class="pb-2" in:foldBlock out:foldBlock>
        {#if g.kind === 'shared'}
          <p class="text-muted-foreground px-2 pb-2 text-xs" data-testid="habits-shared-hint">
            {m.routines_shared_with_me_hint()}
          </p>
        {/if}
        {@render habitCards(g.habits, g.key)}
      </div>
    {/if}
    {#if g.kind === 'none' || g.kind === 'mine'}
      {#if g.habits.length && !closed}{@render addRow(undefined, true, () => ui.create(null))}{/if}
    {:else if g.kind === 'list'}
      {@render addRow(m.habit_add_to_category({ name: name || m.untitled() }), false, () => {
        if (closed) toggleKey(g.key);
        ui.create(g.list.id);
      })}
    {/if}
  </section>
{/snippet}

<div class="relative flex min-h-0 flex-1">
  <div
    class="min-w-0 flex-1 overflow-y-auto px-2 pb-6 scrollbar-gutter-stable max-sm:pb-nav-room md:ps-view-start md:pe-view-end md:scrollbar-gutter-both"
    data-testid="habits"
    data-group-by={by}
    {@attach scrollFade}
  >
    {#if placed.length || (byCategory && shownCats.length && !allHidden)}
      <div
        bind:this={gridEl}
        {@attach measureWidth}
        {@attach pan}
        style:--days-x={shift ? `${shift}px` : undefined}
        class="flex flex-col"
        data-add-rows
        data-habit-dragging={dragging || undefined}
      >
        {#if mode === 'table' && placed.length}
          <!-- The days, once, over every group's rows -->
          <HabitTable
            habits={[]}
            {today}
            days={table.days}
            shown={table.shown}
            testid="habits-table-days"
            header
            onselect={() => {}}
            oncheckin={() => {}}
          />
        {/if}
        <DragDropProvider {...dnd}>
          <!-- In the room above the first heading (it's never tight for this). Taken for the whole
               drag when no habit was without a category as it started; seen until one is. -->
          {#if byCategory && headed}
            <HabitNoCategoryDrop
              id={NO_CATEGORY_DROP}
              active={dragging === 'habit' && !heldGrids.has(NONE)}
              shown={!groups[0]?.habits.length}
            />
          {/if}
          {#each groups as g (g.key)}
            {#if g.kind === 'category'}
              <SortableColumn
                id="cat:{g.category.id}"
                index={shownCategories.indexOf(g.category)}
                button="[data-section-toggle]"
              >
                {#snippet children(handle)}{@render categoryGroup(
                    g,
                    shownCategories.indexOf(g.category),
                    handle,
                  )}{/snippet}
              </SortableColumn>
            {:else if has(g)}
              {@render otherGroup(g)}
            {/if}
          {/each}
          <!-- A copy follows the pointer; the habit stays in its place, faded, and the copy lands on
               it when dropped (the shadow on ::after fades as it lands). -->
          <DragOverlay dropAnimation={landOnRow}>
            {#snippet children(source)}
              {@const id = habitSource(source)}
              {@const h = at(String(id))}
              {@const c = categories.find((x) => `cat:${x.id}` === id)}
              {#if h}
                <div
                  {@attach lift}
                  class={[
                    'drag-lift bg-background relative after:pointer-events-none after:absolute after:inset-0 after:shadow-lg',
                    mode === 'table'
                      ? 'after:rounded-md rounded-md'
                      : 'after:rounded-surface rounded-surface',
                  ]}
                >
                  {#if mode === 'table'}
                    <HabitTable
                      habits={[h]}
                      {today}
                      days={table.days}
                      shown={table.shown}
                      header={false}
                      onselect={() => {}}
                      oncheckin={() => {}}
                    />
                  {:else}
                    <HabitCard
                      habit={h}
                      {today}
                      {mode}
                      label={labelOf(h)}
                      onselect={() => {}}
                      oncheckin={() => {}}
                      ontap={() => {}}
                    />
                  {/if}
                </div>
              {:else if c}
                <div
                  class="bg-background text-foreground drag-lift rounded-md px-2 py-1 text-base font-semibold shadow-md"
                >
                  {c.name || m.untitled()}
                </div>
              {/if}
            {/snippet}
          </DragOverlay>
        </DragDropProvider>
      </div>
      {#if byCategory}
        <Button
          variant="muted"
          size="sm"
          class="mt-2 self-start"
          data-testid="add-habit-category"
          onclick={() => void addCategory()}
        >
          <SectionIcon />{m.habit_add_category()}
        </Button>
      {/if}
    {:else}
      {#if allHidden}
        <EmptyState text={ui.todayOnly ? m.routines_nothing_today() : m.habits_all_hidden()}>
          <Button
            class="mt-1"
            variant="secondary"
            data-testid="habits-show-all"
            onclick={() => {
              ui.unhideAll();
              ui.todayOnly = false;
            }}><Eye />{m.calendar_show_all()}</Button
          >
        </EmptyState>
      {:else}
        <EmptyState text={m.habits_empty()}>
          <Button class="mt-1" onclick={() => ui.create(ui.pageList)}
            ><Plus />{m.habit_new()}</Button
          >
        </EmptyState>
      {/if}
    {/if}

    {#if archived.length}
      <div class="mt-4">
        <SectionHeader
          section={null}
          label={m.habit_archived()}
          icon={Archive}
          count={archived.length}
          collapsed={!showArchived}
          ontoggle={() => (showArchived = !showArchived)}
          testid="archived-habits-heading"
        />
      </div>
      {#if showArchived}
        <ul data-testid="archived-habits" in:foldBlock out:foldBlock>
          {#each archived as h (h.id)}
            <li class="hover:bg-accent flex items-center gap-3 rounded-md px-2 py-1.5">
              <button
                type="button"
                class="focus-ring flex min-w-0 flex-1 items-center gap-3 text-left text-sm"
                onclick={() => ui.show(h.id)}
              >
                <ListIcon list={habitIcon(h)} />
                <span class="truncate">{h.name || m.untitled()}</span>
              </button>
              <Button variant="ghost" size="sm" onclick={() => ui.archive(h, false)}>
                {m.habit_unarchive()}
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
</div>
