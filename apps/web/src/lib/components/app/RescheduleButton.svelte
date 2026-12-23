<script lang="ts">
  import CalendarCheck from '@lucide/svelte/icons/calendar-check';
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
  import Sunrise from '@lucide/svelte/icons/sunrise';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { addDays, nextMonday } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { isLate } from '#lib/arrange.js';
  import type { Task } from '#lib/tasks.js';
  import { menuRow } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import DueCalendar from './DueCalendar.svelte';

  /**
   * Today's Overdue heading: Reschedule moves the dates of the tasks overdue (started on an
   * earlier day, or past their deadline) to one day at once.
   */
  const { nav, model, act, shell } = getWorkspace();
  const today = $derived(nav.today);
  const overdue = $derived(
    model.dueToday.filter((t: Task) => t.kind === 'task' && isLate(t, today)),
  );

  let open = $state(false);

  function pick(date: string) {
    open = false;
    void act.reschedule(overdue, date);
  }

  const choices = $derived([
    { label: m.day_today(), icon: CalendarCheck, date: today, testid: 'reschedule-today' },
    {
      label: m.day_tomorrow(),
      icon: Sunrise,
      date: addDays(today, 1),
      testid: 'reschedule-tomorrow',
    },
    {
      label: m.next_week(),
      icon: CalendarPlus,
      date: nextMonday(today),
      testid: 'reschedule-week',
    },
  ]);
</script>

{#if overdue.length}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="sm"
          class="text-primary-text -my-[calc((var(--control-sm)-1.25rem)/2)] px-2"
          data-testid="reschedule"
        >
          <CalendarClock class="size-section-mark" />
          {m.reschedule()}
        </Button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      class="w-72 p-2"
      align="start"
      collisionPadding={8}
      data-testid="reschedule-menu"
    >
      <p class="text-muted-foreground px-2 pt-1 pb-2 text-xs">
        {m.reschedule_desc({ count: overdue.length })}
      </p>
      {#each choices as c (c.testid)}
        <button
          type="button"
          class={menuRow(shell.phone)}
          data-testid={c.testid}
          onclick={() => pick(c.date)}
        >
          <c.icon class="text-muted-foreground" />
          {c.label}
        </button>
      {/each}
      <div class="my-2 border-t"></div>
      <div class="px-2 pb-1">
        <DueCalendar value={null} onpick={pick} />
      </div>
    </Popover.Content>
  </Popover.Root>
{/if}
