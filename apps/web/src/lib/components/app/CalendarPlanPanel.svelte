<script lang="ts">
  import { ticked } from '#lib/motion.svelte.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import X from '@lucide/svelte/icons/x';
  import Check from '@lucide/svelte/icons/check';
  import Search from '@lucide/svelte/icons/search';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import { onActivate } from '#lib/activate.js';
  import { colorText } from '#lib/colors.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { dayLabel } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import type { CalendarPage } from '#lib/calendar-page/view.svelte.js';
  import type { SchedulePlan } from '#lib/calendar-page/plan.svelte.js';
  import type { CalendarPlacing } from '#lib/calendar-page/place.svelte.js';
  import { Portal } from 'bits-ui';
  import { untrack } from 'svelte';
  import { EASE, MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import { animateLayout } from '#lib/motion/runtime/self-check.js';

  /** Desktop Plan mode's To schedule beside the days (CalendarPage), with its filters. */
  let { cal, sched, place }: { cal: CalendarPage; sched: SchedulePlan; place: CalendarPlacing } =
    $props();

  // Coming and going, it glides as the sidebar does (OVKYVBvW): its room widens from the window's
  // right edge and narrows back, the days laid out for what's left on every frame. Made at once,
  // the days jumped by the panel's width in one frame (motion.md rule 1; the uncovering and
  // cross-fade before it read as half-done, vIohy5ee). Kept while it leaves.
  let leaving = $state(false);
  let room: HTMLElement | undefined;
  let glide: Animation | undefined;
  /** Its room from the width drawn now (mid-glide too) to `to`, then `done` */
  function slide(el: HTMLElement, to: number, done: () => void) {
    const from = el.getBoundingClientRect().width;
    glide?.cancel();
    glide = undefined;
    if (reducedMotion() || Math.abs(from - to) < 0.5) return done();
    el.style.width = `${to}px`;
    el.style.overflow = 'hidden';
    // (Its grip is clipped meanwhile: not dragged mid-glide)
    el.style.pointerEvents = 'none';
    const a = animateLayout(
      el,
      [{ width: `${from}px` }, { width: `${to}px` }],
      { duration: MOTION.panel, easing: EASE.inOut },
      'the days make room for To schedule as for the sidebar: their columns follow it every frame',
    );
    glide = a;
    a.finished.then(
      () => {
        if (glide !== a) return;
        glide = undefined;
        done();
      },
      () => {},
    );
  }
  /** At rest: as wide as the panel in it (its grip outside, not clipped) */
  const rest = (el: HTMLElement) => {
    el.style.width = '';
    el.style.overflow = '';
    el.style.pointerEvents = '';
  };
  // On when the calendar opens: there at once, as the page (navigation is instant)
  let entering = untrack(() => cal.plan.on);
  // Mounted: from nothing to the panel's width
  function grow(el: HTMLElement) {
    room = el;
    if (entering) entering = false;
    else {
      el.style.width = '0px';
      slide(el, sched.planWidth, () => rest(el));
    }
    return () => {
      glide?.cancel();
      glide = undefined;
      if (room === el) room = undefined;
    };
  }
  // (Before the DOM updates: the panel stays while its room narrows to nothing.)
  $effect.pre(() => {
    const on = cal.plan.on;
    untrack(() => {
      const el = room;
      if (!el) return;
      if (on) {
        leaving = false;
        slide(el, sched.planWidth, () => rest(el));
      } else {
        leaving = true;
        slide(el, 0, () => (leaving = false));
      }
    });
  });
</script>

<!-- ============ Desktop To schedule ============ -->

{#snippet planPanel()}
  <aside
    class={cn(
      'relative flex min-h-0 flex-1 shrink-0 flex-col',
      place.dropHere({ kind: 'tray' }) && 'bg-accent',
    )}
    style="width: {sched.planWidth}px"
    data-probe="calendar-tray"
    data-cal-drop="tray"
    aria-label={m.calendar_to_schedule()}
    data-testid="calendar-tray"
  >
    <!-- Its left edge, to make it wider or narrower (a focusable separator: WAI-ARIA's window
         splitter, which Svelte's checks don't know). -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="group/grip absolute inset-y-6 -start-2 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center outline-none"
      role="separator"
      aria-orientation="vertical"
      aria-label={m.calendar_plan_width()}
      aria-valuenow={sched.planWidth}
      aria-valuemin={sched.PLAN_MIN}
      aria-valuemax={sched.PLAN_MAX}
      tabindex="0"
      data-testid="tray-resize"
      onpointerdown={sched.resizePlan}
      onkeydown={sched.resizePlanKey}
      ondblclick={() => (prefs.calendarPlanWidth.current = 288)}
    >
      <span
        class={cn(
          'h-10 w-1 rounded-full transition-colors',
          sched.planDragged !== null
            ? 'bg-ring'
            : 'group-hover/grip:bg-ring/70 group-focus-visible/grip:bg-ring bg-transparent',
        )}
      ></span>
    </div>
    <div class="flex items-center justify-between px-4 pt-3 pb-2">
      <h3 class="text-sm font-medium">{m.calendar_to_schedule()}</h3>
      <Button
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label={m.settings_close()}
        data-testid="calendar-plan-close"
        onclick={() => (cal.plan.on = false)}><X class="size-4" /></Button
      >
    </div>
    <!-- Narrowing it down: the name here, the rest behind the filter button (shown as chips
         below once picked). -->
    <div class="flex items-center gap-1 px-3 pb-1.5">
      <label
        class="bg-muted/70 focus-within:ring-ring/50 flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 focus-within:ring-2"
      >
        <Search class="text-muted-foreground size-3.5 shrink-0" />
        <input
          class="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none"
          placeholder={m.calendar_plan_search()}
          aria-label={m.calendar_plan_search()}
          bind:value={sched.planQuery}
          data-testid="tray-search"
          onkeydown={(e) => {
            if (e.key === 'Escape' && sched.planQuery) {
              e.stopPropagation();
              sched.planQuery = '';
            }
          }}
        />
      </label>
      <Popover.Root bind:open={sched.filtersOpen}>
        <Popover.Trigger
          class={cn(
            'hover:bg-accent hover:text-foreground relative flex size-7 shrink-0 items-center justify-center rounded-md',
            sched.filtersOn || sched.filtersOpen ? 'text-foreground' : 'text-muted-foreground',
            sched.filtersOpen && 'bg-accent',
          )}
          aria-label={m.calendar_filters()}
          data-testid="tray-filters"
          {...tip(m.calendar_filters())}
        >
          <ListFilter class="size-4" />
          {#if sched.filtersOn}<span
              class="bg-state text-state-foreground absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full text-tiny font-semibold tabular-nums"
              >{sched.filtersOn}</span
            >{/if}
        </Popover.Trigger>
        <Popover.Content
          class="flex max-h-[70vh] w-64 flex-col gap-3 overflow-y-auto p-2"
          align="end"
        >
          {@render planFilterMenu()}
        </Popover.Content>
      </Popover.Root>
    </div>
    <div
      class="segmented mx-3 mb-2 flex-wrap"
      role="radiogroup"
      aria-label={m.calendar_to_schedule()}
    >
      {#each [{ v: 'none', l: m.calendar_no_date() }, { v: 'overdue', l: m.calendar_overdue() }, { v: 'week', l: m.calendar_this_week() }] as f (f.v)}
        <button
          type="button"
          role="radio"
          aria-checked={sched.planFilter === f.v}
          class="segment"
          onclick={() => (sched.planFilter = f.v as 'none' | 'overdue' | 'week')}
          >{f.l}<span class="text-subtle-foreground ml-1 tabular-nums"
            >{sched.planCounts[f.v as 'none' | 'overdue' | 'week']}</span
          ></button
        >
      {/each}
    </div>
    {#if sched.filtersOn}
      <div class="flex flex-wrap items-center gap-1 px-3 pb-2" data-testid="tray-chips">
        {#if sched.planFilters.current.priority}
          {@render filterChip(
            `≥ ${sched.priorityName(sched.planFilters.current.priority)}`,
            () => (sched.planFilters.current = { ...sched.planFilters.current, priority: 0 }),
          )}
        {/if}
        {#each sched.planFilters.current.lists as id (id)}
          {@const l = cal.layers.lists.find((x) => x.id === id)}
          {@render filterChip(l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : '…', () =>
            sched.toggleIn('lists', id),
          )}
        {/each}
        {#each sched.planFilters.current.tags as tag (tag)}
          {@render filterChip(`#${tag}`, () => sched.toggleIn('tags', tag))}
        {/each}
      </div>
    {/if}
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2">
      {#each sched.planList as t (t.id)}
        <!-- svelte-ignore a11y_no_static_element_interactions (the pointer drags it; keys open the
             task on its title, the button inside) -->
        <div
          class={cn(
            'hover:bg-accent grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 rounded-md px-2 py-1.5 text-sm select-none pointer-fine:cursor-pointer focus-ring-within',
            place.drag?.task.id === t.id && place.drag.moved && 'opacity-30',
          )}
          data-testid="tray-task"
          data-task-id={t.id}
          onpointerdown={(e) => place.grab(e, t, 'move')}
        >
          <TaskCheckbox
            checked={ticked(t)}
            onchange={(c) => void cal.act.toggle(t, c)}
            class="mt-0.5"
            aria-label={t.title}
          />
          <span
            class="min-w-0 outline-none"
            role="button"
            tabindex="0"
            data-open
            data-focus-in
            onkeydown={onActivate(() => cal.sel.open(t.id))}
          >
            <span class="line-clamp-2">{t.title || m.untitled()}</span>
            {#if t.start}<span class="text-destructive block text-xs"
                >{dayLabel(t.start.date, cal.today)}</span
              >{/if}
          </span>
          {#if t.duration}<span class="text-subtle-foreground pt-0.5 text-xs tabular-nums"
              >{cal.hoursText(t.duration)}</span
            >{/if}
        </div>
      {:else}
        <p class="text-muted-foreground py-6 text-center text-xs">{m.calendar_plan_nothing()}</p>
      {/each}
    </div>
    <p class="text-muted-foreground border-t px-4 py-2.5 text-xs leading-snug">
      {m.calendar_drop_hint()}
    </p>
  </aside>
{/snippet}

{#snippet filterChip(label: string, remove: () => void)}
  <span
    class="bg-accent text-foreground inline-flex max-w-full items-center gap-0.5 rounded-pill py-0.5 ps-2 pe-0.5 text-micro"
  >
    <span class="truncate">{label}</span>
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground hover:bg-background flex size-4 shrink-0 items-center justify-center rounded-full"
      aria-label={m.calendar_remove_filter({ name: label })}
      onclick={remove}><X class="size-3" /></button
    >
  </span>
{/snippet}

<!-- To schedule's filters: a least priority, lists, tags -->
{#snippet planFilterMenu()}
  {@const f = sched.planFilters.current}
  <div class="flex flex-col gap-1">
    <span class="text-muted-foreground px-1.5 text-micro font-medium"
      >{m.calendar_priority_min()}</span
    >
    <div class="segmented grid grid-cols-4" role="radiogroup" {@attach segmentGlide}>
      {#each [0, 1, 2, 3] as p (p)}
        <button
          type="button"
          role="radio"
          aria-checked={f.priority === p}
          class="segment truncate px-1"
          onclick={() => (sched.planFilters.current = { ...f, priority: p })}
          >{p ? sched.priorityName(p) : m.calendar_any()}</button
        >
      {/each}
    </div>
  </div>
  <div class="flex flex-col">
    <span class="text-muted-foreground px-1.5 pb-0.5 text-micro font-medium"
      >{m.filter_rule_lists()}</span
    >
    {#each cal.layers.lists as l (l.id)}
      {@const on = f.lists.includes(l.id)}
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        class="hover:bg-accent active:bg-accent flex min-h-7 items-center gap-2.5 rounded-md px-1.5 text-left text-meta"
        data-testid="tray-filter-list"
        onclick={() => sched.toggleIn('lists', l.id)}
      >
        <span
          class={cn(
            'tint-mark flex size-3.5 shrink-0 items-center justify-center rounded-check border-[1.5px] border-current',
            colorText(l.color) || colorText('gray'),
            on && 'bg-current',
          )}
          >{#if on}<Check class="text-background size-2.5" strokeWidth={3.5} />{/if}</span
        >
        <ListIcon list={l} class={cn('-mx-0.5 size-3.5', l.inbox && !l.color && 'text-inbox')} />
        <span class="truncate">{l.inbox ? m.list_inbox() : l.name || m.untitled()}</span>
      </button>
    {/each}
  </div>
  {#if cal.model.tagNames.length}
    <div class="flex flex-col gap-1">
      <span class="text-muted-foreground px-1.5 text-micro font-medium">{m.tags()}</span>
      <div class="flex flex-wrap gap-1 px-1">
        {#each cal.model.tagNames as tag (tag)}
          {@const on = f.tags.includes(tag)}
          <button
            type="button"
            aria-pressed={on}
            class={cn(
              'rounded-pill px-2 py-0.5 text-xs',
              on
                ? 'bg-state text-state-foreground'
                : 'bg-fill-quiet text-muted-foreground hover:text-foreground',
            )}
            onclick={() => sched.toggleIn('tags', tag)}>#{tag}</button
          >
        {/each}
      </div>
    </div>
  {/if}
  {#if sched.filtersOn}
    <button
      type="button"
      class="text-muted-foreground hover:text-foreground self-start px-1.5 text-xs"
      onclick={() => (sched.planFilters.current = { lists: [], tags: [], priority: 0 })}
      >{m.filter_reset()}</button
    >
  {/if}
{/snippet}

<!-- In its column beside the page, as the sidebar is beside it (MainApp's data-plan-column) -->
{#if cal.plan.on || leaving}<Portal to="[data-plan-column]"
    ><div class="flex min-h-0 flex-1 flex-col" data-plan-room inert={leaving} {@attach grow}>
      {@render planPanel()}
    </div></Portal
  >{/if}
