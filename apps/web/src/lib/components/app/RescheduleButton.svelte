<script lang="ts">
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { m } from '#lib/i18n.js';
  import { isLate } from '#lib/arrange.js';
  import type { Task } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ReschedulePanel from './ReschedulePanel.svelte';

  /**
   * Today's Overdue heading: Reschedule moves the dates of the tasks overdue (started on an
   * earlier day, or past their deadline) to one day at once.
   */
  const { nav, model, act } = getWorkspace();
  const today = $derived(nav.today);
  const overdue = $derived(
    model.dueToday.filter((t: Task) => t.kind === 'task' && isLate(t, today)),
  );

  let open = $state(false);

  function pick(date: string) {
    open = false;
    void act.reschedule(overdue, date);
  }
</script>

{#if overdue.length}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost-accent"
          size="sm"
          class="-my-[calc((var(--control-sm)-1.25rem)/2)] px-2"
          data-testid="reschedule"
        >
          <CalendarClock class="size-section-mark" />
          {m.reschedule()}
        </Button>
      {/snippet}
    </Popover.Trigger>
    <ReschedulePanel desc={m.reschedule_desc({ count: overdue.length })} onpick={pick} />
  </Popover.Root>
{/if}
