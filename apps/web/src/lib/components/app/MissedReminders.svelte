<script lang="ts">
  import CheckCheck from '@lucide/svelte/icons/check-check';
  import { Button } from '#lib/components/ui/button/index.js';
  import { weekdayShort } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { reminderHeading, reminderNote } from '#lib/reminder-rows.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { Missed } from '#lib/workspace/reminders.svelte.js';
  import ReminderRow from './ReminderRow.svelte';

  /**
   * Reminders that fired and still wait, newest first, as agenda rows (ReminderRow): the box deals
   * with one, the row opens it. In the Reminders tab and in For you (Missed reminders). Ones not seen
   * on any device yet (what the bell counts) carry a dot; each row's ⋯ and swipe mark one seen, "All
   * seen" next to the heading every one (OrmvtmCK); `explain` (For you) says when each reminded and
   * why it waits.
   */
  let {
    rows,
    heading,
    explain = false,
  }: { rows: Missed[]; heading?: string; explain?: boolean } = $props();

  const { reminders, data } = getWorkspace();
  const unseen = $derived(rows.filter((r) => !reminders.seen(r)));

  /** "Missed Mon, Tue" for a repeat that missed several days, else what it was for */
  const missedNote = (r: Missed) =>
    r.occs.length > 1
      ? m.reminders_missed_days({ days: r.occs.map((d) => weekdayShort(d)).join(', ') })
      : reminderNote(data.view, r.last);
</script>

{#snippet allSeen()}
  {#if unseen.length}
    <Button
      variant="ghost"
      size="xs"
      class="text-primary-text -me-2 shrink-0"
      data-testid="reminders-all-seen"
      title={m.reminders_all_seen_long()}
      onclick={() => void reminders.markSeen(unseen)}><CheckCheck />{m.reminders_all_seen()}</Button
    >
  {/if}
{/snippet}

<section class="flex min-w-0 flex-col gap-1" data-testid="reminders-missed">
  {#if heading}
    <div class="flex min-h-7 items-center gap-2">
      <h2 class={cn(reminderHeading, 'text-primary-text flex-1')}>
        {heading} · {rows.length}
      </h2>
      {@render allSeen()}
    </div>
  {:else if unseen.length}
    <div class="flex justify-end">{@render allSeen()}</div>
  {/if}
  <ul class="flex flex-col">
    {#each rows as r (r.last.id)}
      <ReminderRow
        entry={r.last}
        note={missedNote(r)}
        missed
        fresh={!reminders.seen(r)}
        onseen={() => void reminders.markSeen([r])}
        {explain}
        days={r.occs.length > 1 ? missedNote(r) : undefined}
        testid="reminder-missed"
      />
    {/each}
  </ul>
</section>
