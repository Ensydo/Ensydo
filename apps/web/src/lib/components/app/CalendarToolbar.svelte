<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Layers from '@lucide/svelte/icons/layers';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import CalendarLayersMenu from './CalendarLayers.svelte';
  import CalendarMini from './CalendarMini.svelte';
  import SidebarButton from './SidebarButton.svelte';
  import CalendarViewMenu from './CalendarViewMenu.svelte';
  import type { CalendarPage } from '#lib/calendar-page/view.svelte.js';
  import type { SchedulePlan } from '#lib/calendar-page/plan.svelte.js';

  /** The desktop calendar's toolbar (CalendarPage): Today, earlier/later, where it is, then the View menu, what's shown, Plan. */
  let { cal, sched }: { cal: CalendarPage; sched: SchedulePlan } = $props();
</script>

<!-- ============ Desktop toolbar ============ -->

{#snippet toolbar()}
  <!-- (A container: the ranges' switcher shows where it has room, CalendarViewMenu) -->
  <div
    class="@container flex items-center gap-1 px-5 pt-3 pb-2 md:ps-[calc(var(--gs,var(--g,0rem))+1rem+var(--sb,0px))] md:pe-[calc(var(--ge,var(--g,0rem))+1rem+var(--sb,0px))]"
    data-testid="calendar-toolbar"
  >
    <!-- Narrower than md (the rail's away): the drawer's button, as in every view's header. -->
    <SidebarButton class="-ml-3" />
    <!-- As calendars have it (vIohy5ee): Today, earlier and later, then where it is. Wide: as
         far from the island's left edge as from its top. -->
    <Button
      variant="secondary"
      class="me-1 px-3 md:-ms-3.25"
      data-testid="calendar-today"
      onclick={cal.goToday}>{m.day_today()}</Button
    >
    <Button
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:bg-accent hover:text-foreground"
      aria-label={m.calendar_previous()}
      {...tip(m.calendar_previous(), '←')}
      onclick={() => cal.go(-1)}><ChevronLeft class="size-4" /></Button
    >
    <Button
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:bg-accent hover:text-foreground me-2"
      aria-label={m.calendar_next()}
      {...tip(m.calendar_next(), '→')}
      onclick={() => cal.go(1)}><ChevronRight class="size-4" /></Button
    >
    {#if cal.sidebarOut}
      <!-- The column has the small month. -->
      <h2
        class="text-xl font-semibold title-lg first-letter:uppercase"
        data-testid="calendar-title"
      >
        {cal.title}
      </h2>
    {:else}
      <Popover.Root bind:open={cal.monthOpen}>
        <Popover.Trigger
          class="hover:bg-accent -ml-1.5 flex items-center gap-1 rounded-control px-1.5 py-0.5"
          aria-label={m.calendar_jump()}
        >
          <h2
            class="text-xl font-semibold title-lg first-letter:uppercase"
            data-testid="calendar-title"
          >
            {cal.title}
          </h2>
          <ChevronDown class="text-muted-foreground size-4" />
        </Popover.Trigger>
        <Popover.Content class="w-64 p-3" align="start">
          <CalendarMini
            anchor={cal.anchor}
            today={cal.today}
            from={cal.range === 'month' ? null : cal.first}
            to={cal.range === 'month' ? null : cal.end}
            onpick={cal.jump}
          />
        </Popover.Content>
      </Popover.Root>
    {/if}
    <span class="flex-1"></span>
    <CalendarViewMenu {cal} />
    {#if !cal.sidebarOut}
      <Popover.Root bind:open={cal.layersOpen}>
        <Popover.Trigger
          class={cn(
            'text-muted-foreground hover:bg-accent hover:text-foreground flex size-8 items-center justify-center rounded-control',
            cal.layersOpen && 'bg-accent text-foreground',
          )}
          aria-label={m.calendar_layers()}
          data-testid="calendar-layers-button"
          {...tip(m.calendar_layers(), 'L')}
        >
          <Layers class="size-4" />
        </Popover.Trigger>
        <Popover.Content class="max-h-[70vh] w-64 overflow-y-auto p-2" align="end">
          <CalendarLayersMenu layers={cal.layers} onleave={() => (cal.layersOpen = false)} />
        </Popover.Content>
      </Popover.Root>
    {/if}
    <button
      type="button"
      class={cn(
        // (Wide: as far from the island's right edge as from its top, as Today from its left)
        'ms-1 flex h-8 items-center gap-1.5 rounded-control px-3 text-sm font-medium transition-colors md:-me-3.25',
        cal.plan.on
          ? 'bg-selection text-foreground ring-state/40 ring-1 ring-inset'
          : // (A primary button in all but name: its label weight too)
            'bg-primary text-primary-foreground hover:bg-primary-hover font-(weight:--primary-label-weight) shadow-sm',
      )}
      aria-pressed={cal.plan.on}
      data-testid="calendar-plan"
      {...tip(m.calendar_plan_hint(), 'P')}
      onclick={() => (cal.plan.on = !cal.plan.on)}
    >
      <ListTodo class="size-4" />{m.calendar_plan()}
      {#if !cal.plan.on && sched.toSchedule}<span
          class="bg-primary-foreground/20 rounded-full px-1.5 text-xs tabular-nums"
          >{sched.toSchedule}</span
        >{/if}
    </button>
  </div>
{/snippet}

{@render toolbar()}
