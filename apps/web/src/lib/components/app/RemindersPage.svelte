<script lang="ts">
  import EmptyState from './EmptyState.svelte';
  import type { TimelineEntry } from '@ensydo/kernel';
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Repeat from '@lucide/svelte/icons/repeat';
  import X from '@lucide/svelte/icons/x';
  import { chip } from '#lib/chip.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { dayLabel, localDate, weekdayShort } from '#lib/dates.js';
  import { m } from '#lib/i18n.js';
  import { reminderNote, reminderTime } from '#lib/reminder-rows.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import MissedReminders from './MissedReminders.svelte';
  import ReminderRow from './ReminderRow.svelte';

  /**
   * The Reminders tab of Updates: reminders of tasks and habits that fired and still
   * wait (Missed), then the ones coming this week, by day. Worked out from the records, so a
   * reminder dealt with anywhere leaves Missed by itself. A row opens its task or habit.
   */
  const ws = getWorkspace();
  const { data, shell, reminders } = ws;
  const view = $derived(data.view);

  const today = $derived(localDate(new Date(reminders.now)));

  /** What a reminder is of, for the filter: a one-off task, a repeating one, a habit */
  type Kind = 'task' | 'repeat' | 'habit';
  const KINDS: Kind[] = ['task', 'repeat', 'habit'];
  const kindOf = (e: TimelineEntry): Kind =>
    e.type === 'habit' ? 'habit' : view.tasks.get(e.id)?.repeat ? 'repeat' : 'task';
  const chosen = $derived(prefs.remindersKinds.current);
  const shows = (e: TimelineEntry) => !chosen.length || chosen.includes(kindOf(e));
  function toggleKind(k: Kind) {
    prefs.remindersKinds.current = chosen.includes(k)
      ? chosen.filter((x) => x !== k)
      : KINDS.filter((x) => x === k || chosen.includes(x));
  }
  /** The kinds there are (with how many tasks or habits), and the chosen ones even without any */
  const kinds = $derived.by(() => {
    const ids = new Map<Kind, Set<string>>(KINDS.map((k) => [k, new Set()]));
    for (const e of [...reminders.missed.map((r) => r.last), ...reminders.coming])
      ids.get(kindOf(e))!.add(e.id);
    return KINDS.map((k) => ({ kind: k, count: ids.get(k)!.size })).filter(
      (k) => k.count || chosen.includes(k.kind),
    );
  });
  const kindLabel = (k: Kind) =>
    ({
      task: m.reminders_kind_tasks(),
      repeat: m.reminders_kind_repeating(),
      habit: m.view_habits(),
    })[k];
  const kindIcon = { task: CircleCheck, repeat: RefreshCw, habit: Repeat };

  const missed = $derived(reminders.missed.filter((r) => shows(r.last)));
  const days = $derived.by(() => {
    const out: { day: string; entries: TimelineEntry[] }[] = [];
    for (const e of reminders.coming) {
      if (!shows(e)) continue;
      const day = localDate(e.at);
      if (out.at(-1)?.day !== day) out.push({ day, entries: [] });
      out.at(-1)!.entries.push(e);
    }
    // Today always, for the now line (its reminders may all have gone by)
    if (out.length && out[0]!.day !== today) out.unshift({ day: today, entries: [] });
    return out;
  });
  /** A day of the agenda: its date in a column on the left */
  const agendaDay = 'grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-2 md:gap-x-3';
  const dateCol = 'flex flex-col items-center gap-0.5 pt-1.5';
</script>

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
  {@attach scrollFade}
  data-testid="reminders-view"
>
  <div class="flex flex-col gap-6 pt-1 max-sm:px-2">
    {#if kinds.length > 1 || chosen.length}
      <div
        class={cn('flex flex-wrap items-center gap-1.5', shell.phone ? '-ms-3' : '-ms-2.5')}
        role="group"
        aria-label={m.reminders_filter()}
        data-testid="reminders-filter"
      >
        {#each kinds as k (k.kind)}
          {@const on = chosen.includes(k.kind)}
          {@const Icon = kindIcon[k.kind]}
          <button
            type="button"
            aria-pressed={on}
            class={cn(
              chip(shell.phone),
              'focus-ring cursor-pointer',
              on ? 'bg-accent text-foreground' : 'text-muted-foreground bg-transparent',
            )}
            data-testid="reminders-kind"
            data-kind={k.kind}
            onclick={() => toggleKind(k.kind)}
          >
            <Icon class="shrink-0" aria-hidden="true" />
            <span class="truncate">{kindLabel(k.kind)}</span>
            {#if on}
              <X class="text-muted-foreground shrink-0" aria-hidden="true" />
            {:else}<span class="text-muted-foreground text-micro">{k.count}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
    <!-- An agenda (vdCQhbAj): each day's date in a column on the left, its reminders beside it;
         the missed ones first, then now, then the week. -->
    {#if missed.length}
      <section class={agendaDay} data-testid="reminders-missed-day">
        <div class={dateCol}>
          <h2 class="section-label text-primary-text">{m.reminders_missed()}</h2>
          <span class="text-primary-text text-lg font-semibold tabular-nums">{missed.length}</span>
        </div>
        <MissedReminders rows={missed} />
      </section>
    {/if}
    {#if days.length}
      {#each days as d (d.day)}
        {@const isToday = d.day === today}
        <section class={agendaDay} data-testid="reminders-day" aria-label={dayLabel(d.day, today)}>
          <div class={dateCol}>
            <h2 class="section-label">{weekdayShort(d.day)}</h2>
            <span
              class={cn(
                'flex size-8 items-center justify-center rounded-full text-lg font-semibold tabular-nums',
                isToday && 'bg-today text-background',
              )}
              aria-hidden="true">{Number(d.day.slice(8))}</span
            >
          </div>
          <ul class="flex flex-col">
            {#if isToday}
              <li
                class="text-today flex items-center gap-2 py-1 text-xs font-semibold tabular-nums"
                data-testid="reminders-now"
              >
                <span class="bg-today size-2 rounded-full" aria-hidden="true"></span>
                <span class="whitespace-nowrap"
                  >{m.reminders_now()} · {reminderTime(new Date(reminders.now))}</span
                >
                <span class="bg-today/40 h-0.5 flex-1 rounded-full" aria-hidden="true"></span>
              </li>
            {/if}
            {#each d.entries as e (`${e.id}|${+e.at}`)}
              <ReminderRow entry={e} note={reminderNote(data.view, e)} testid="reminder-coming" />
            {/each}
          </ul>
        </section>
      {/each}
    {:else if !missed.length}
      <EmptyState text={chosen.length ? m.reminders_empty_filtered() : m.reminders_empty()} />
    {/if}
  </div>
</div>
