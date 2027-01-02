<script lang="ts">
  import { foldBlock } from '#lib/motion.svelte.js';
  import { m } from '#lib/i18n.js';
  import { eventCount } from '#lib/workspace/calendars.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import ScheduleDayRows from './ScheduleDayRows.svelte';
  import SectionHeader from './SectionHeader.svelte';

  /**
   * The external calendars' events of some days: Today shows one day with a "now" line above its
   * tasks, Upcoming the next week by day (after its groups unless they're by date: then each
   * day's are under its heading, 6zRmgfRH). All-day events come first. Rows and heading are the
   * tasks' own, so the view reads as one list (RySfNIC7).
   */
  let { days }: { days: number } = $props();

  const { nav, calendars, lists } = getWorkspace();
  const today = $derived(nav.today);
  const foldKey = $derived(`schedule:${days === 1 ? 'today' : 'upcoming'}`);
  const folded = $derived(lists.collapsed.current.includes(foldKey));

  const byDay = $derived(calendars.schedule(today, days));
  const count = $derived(eventCount(byDay));
</script>

{#if count}
  <section aria-label={m.schedule()} data-testid="schedule" data-view-part>
    <!-- The same heading and rows as the tasks' groups (RySfNIC7) -->
    <SectionHeader
      section={null}
      label={m.schedule()}
      icon={CalendarDays}
      iconClass="text-muted-foreground"
      {count}
      collapsed={folded}
      ontoggle={() => lists.toggleCollapsed(foldKey)}
      testid="schedule-heading"
    />
    {#if !folded}
      <div class="flex flex-col gap-2" in:foldBlock out:foldBlock>
        {#each byDay as d (d.day)}
          <ScheduleDayRows day={d} label={days > 1} />
        {/each}
      </div>
    {/if}
  </section>
{/if}
