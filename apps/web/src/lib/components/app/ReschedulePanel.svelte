<script lang="ts">
  import CalendarCheck from '@lucide/svelte/icons/calendar-check';
  import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
  import Sunrise from '@lucide/svelte/icons/sunrise';
  import { MenuRow } from '#lib/components/ui/menu-row/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { addDays, nextMonday } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import DueCalendar from './DueCalendar.svelte';

  /** The popover that moves what's overdue to one day: today, tomorrow, next week or any date. */
  let {
    desc,
    align = 'start',
    onpick,
  }: { desc?: string; align?: 'start' | 'end'; onpick: (date: string) => void } = $props();

  const { nav, shell } = getWorkspace();
  const today = $derived(nav.today);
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

<Popover.Content class="w-72 p-2" {align} collisionPadding={8} data-testid="reschedule-menu">
  {#if desc}
    <p class="text-muted-foreground px-2 pt-1 pb-2 text-xs">{desc}</p>
  {/if}
  {#each choices as c (c.testid)}
    <MenuRow large={shell.phone} data-testid={c.testid} onclick={() => onpick(c.date)}>
      <c.icon class="text-muted-foreground" />
      {c.label}
    </MenuRow>
  {/each}
  {#if desc}<div class="my-2 border-t"></div>{/if}
  <div class={['px-2 pb-1', !desc && 'pt-2']}>
    <DueCalendar value={null} {onpick} />
  </div>
</Popover.Content>
