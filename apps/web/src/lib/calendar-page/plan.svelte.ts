import { PersistedState } from 'runed';
import { rangeDays } from '#lib/calendar-layout.js';
import { addDays } from '#lib/dates.js';
import { weekStartsOn } from '#lib/format.svelte.js';
import { m } from '#lib/i18n.js';
import type { Task } from '#lib/tasks.js';
import { prefs } from '#lib/prefs.svelte.js';
import type { CalendarPage } from './view.svelte.js';

export type SchedulePlan = ReturnType<typeof schedulePlan>;

/** Plan mode's To schedule: the open tasks without a time, its filters and its width (desktop). */
export function schedulePlan(cal: CalendarPage) {
  // ---- To schedule ----

  /** One collator for all comparisons: much faster than localeCompare over thousands of tasks */
  const byTitle = new Intl.Collator();
  let planFilter = $state<'none' | 'overdue' | 'week'>('none');
  // Open tasks of the lists not in the trash or the archive, as the calendar and Today read them,
  // less the lists hidden in the calendar (JzEIUm07: Groceries' items aren't
  // anything to put on a calendar) and what the user may only look at (TZUZD20X).
  const open = $derived(
    cal.data.view.lists
      .filter((l) => cal.layers.shown(`list:${l.id}`))
      .flatMap((l) => l.open)
      .filter((t) => t.kind === 'task' && !t.lookOnly),
  );
  const weekEnd = $derived(addDays(rangeDays(cal.today, 'week', weekStartsOn())[0]!, 7));
  /**
   * Desktop: To schedule narrowed down (this device): by lists, tags and a least priority behind
   * its filter button, by name in its field. The toolbar's count stays the whole of it. The tags
   * last only while the calendar is open: their names would sit unsealed in plain storage
   * (tb3cyt05).
   */
  const kept = new PersistedState<{ lists: string[]; tags?: string[]; priority: number }>(
    'ensydo:calendar-plan-filters',
    { lists: [], priority: 0 },
  );
  let tags = $state<string[]>([]);
  const planFilters = {
    get current(): { lists: string[]; tags: string[]; priority: number } {
      return { lists: kept.current.lists, tags, priority: kept.current.priority };
    },
    set current(f: { lists: string[]; tags: string[]; priority: number }) {
      tags = f.tags;
      kept.current = { lists: f.lists, priority: f.priority };
    },
  };
  // (Remembered by an older version.)
  if (kept.current.tags)
    kept.current = { lists: kept.current.lists, priority: kept.current.priority };
  let planQuery = $state('');
  let filtersOpen = $state(false);
  const filtersOn = $derived(
    planFilters.current.lists.length +
      planFilters.current.tags.length +
      (planFilters.current.priority ? 1 : 0),
  );
  function passes(t: Task) {
    const f = planFilters.current;
    const q = planQuery.trim().toLowerCase();
    return (
      (!q || t.title.toLowerCase().includes(q)) &&
      (!f.lists.length || f.lists.includes(t.listId)) &&
      (!f.tags.length || t.tags.some((x) => f.tags.includes(x))) &&
      t.priority >= f.priority
    );
  }
  const toggleIn = (key: 'lists' | 'tags', v: string) => {
    const f = planFilters.current;
    planFilters.current = {
      ...f,
      [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v],
    };
  };
  const priorityName = (p: number) =>
    [m.priority_none, m.priority_low, m.priority_medium, m.priority_high][p]!();
  const planOf = (f: 'none' | 'overdue' | 'week', all = false) =>
    open
      .filter((t) => all || passes(t))
      .filter((t) =>
        f === 'none'
          ? !t.start && !t.someday
          : f === 'overdue'
            ? !!t.start && t.start.date < cal.today
            : !!t.start && !t.start.time && t.start.date >= cal.today && t.start.date < weekEnd,
      )
      .sort((a, b) => b.priority - a.priority || byTitle.compare(a.title, b.title));
  const planList = $derived(planOf(planFilter).slice(0, 200));
  const planCounts = $derived({
    none: planOf('none').length,
    overdue: planOf('overdue').length,
    week: planOf('week').length,
  });
  const toSchedule = $derived(planOf('none', true).length + planOf('overdue', true).length);
  /** Phones: what tap-to-place offers, overdue first */
  const phonePlan = $derived([...planOf('overdue', true), ...planOf('none', true)].slice(0, 200));

  // To schedule's width: its left edge drags (double-click: back to the usual), this device.
  const PLAN_MIN = 240;
  const PLAN_MAX = 560;
  const clampPlan = (w: number) => Math.round(Math.min(PLAN_MAX, Math.max(PLAN_MIN, w)));
  let planDragged = $state<number | null>(null);
  const planWidth = $derived(clampPlan(planDragged ?? prefs.calendarPlanWidth.current));
  function resizePlan(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const [startX, from] = [e.clientX, planWidth];
    const move = (ev: PointerEvent) => (planDragged = clampPlan(from + startX - ev.clientX));
    const up = () => {
      if (planDragged !== null) prefs.calendarPlanWidth.current = planDragged;
      planDragged = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }
  function resizePlanKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 64 : 16;
    const to = {
      ArrowLeft: planWidth + step,
      ArrowRight: planWidth - step,
      Home: PLAN_MIN,
      End: PLAN_MAX,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    prefs.calendarPlanWidth.current = clampPlan(to);
  }
  return {
    get toSchedule() {
      return toSchedule;
    },
    get planWidth() {
      return planWidth;
    },
    PLAN_MIN,
    PLAN_MAX,
    resizePlan,
    resizePlanKey,
    get planDragged() {
      return planDragged;
    },
    set planDragged(v) {
      planDragged = v;
    },
    get planQuery() {
      return planQuery;
    },
    set planQuery(v) {
      planQuery = v;
    },
    get filtersOpen() {
      return filtersOpen;
    },
    set filtersOpen(v) {
      filtersOpen = v;
    },
    get filtersOn() {
      return filtersOn;
    },
    get planFilter() {
      return planFilter;
    },
    set planFilter(v) {
      planFilter = v;
    },
    get planCounts() {
      return planCounts;
    },
    planFilters,
    priorityName,
    toggleIn,
    get planList() {
      return planList;
    },
    get phonePlan() {
      return phonePlan;
    },
  };
}
