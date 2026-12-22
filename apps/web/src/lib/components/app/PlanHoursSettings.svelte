<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import {
    DEFAULT_PLAN_DAY,
    DEFAULT_PLAN_HOURS,
    minutesOf,
    PLAN_TIMES,
    type PlanDay,
  } from '#lib/calendar-page/plan-hours.js';
  import { formatTime, weekDays } from '#lib/format.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { SettingsGroup, SettingsRow } from './settings/index.js';

  /**
   * Settings › Calendars › Planning hours: per weekday the hours Plan mode looks for free time in,
   * or none (a day off). Synced (`planHours`); the calendar's View menu links here.
   */
  const hours = $derived(app.synced.planHours.current ?? DEFAULT_PLAN_HOURS);
  const set = (day: number, value: PlanDay) =>
    (app.synced.planHours.current = hours.map((h, i) => (i === day ? value : h)));

  const label = (t: string) => {
    const min = minutesOf(t);
    return formatTime(Math.floor(min / 60) % 24, min % 60);
  };
  // A Sunday's date, for the weekdays' names in the app's language
  const dayName = (d: number, weekday: 'long' | 'short' = 'long') =>
    new Date(2026, 10, 1 + d).toLocaleDateString(intlLocale(), { weekday });
  const { shell } = getWorkspace();
</script>

{#snippet time(day: number, plan: { from: string; to: string }, edge: 'from' | 'to')}
  <!-- From: up to half an hour before its end; to: from half an hour after its start -->
  {@const options = PLAN_TIMES.filter((t) =>
    edge === 'from'
      ? t !== '24:00' && minutesOf(t) < minutesOf(plan.to)
      : minutesOf(t) > minutesOf(plan.from),
  )}
  <Select.Root
    type="single"
    value={plan[edge]}
    onValueChange={(v) => v && set(day, { ...plan, [edge]: v })}
  >
    <Select.Trigger
      size="sm"
      class="min-w-[5.5rem] tabular-nums"
      aria-label={`${dayName(day)}: ${edge === 'from' ? m.plan_hours_from() : m.plan_hours_to()}`}
      data-testid="plan-hours-{edge}-{day}">{label(plan[edge])}</Select.Trigger
    >
    <Select.Content class="max-h-72">
      {#each options as t (t)}
        <Select.Item value={t} label={label(t)} class="tabular-nums">{label(t)}</Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
{/snippet}

<SettingsGroup title={m.plan_hours()} desc={m.plan_hours_desc()} testid="plan-hours">
  {#each weekDays() as day (day)}
    {@const plan = hours[day] ?? null}
    <!-- Phones: the short name, a long one ran under the times -->
    <SettingsRow label={dayName(day, shell.phone ? 'short' : 'long')} for="plan-day-{day}">
      <div class="flex items-center gap-2">
        {#if plan}
          {@render time(day, plan, 'from')}
          <span class="text-muted-foreground" aria-hidden="true">–</span>
          {@render time(day, plan, 'to')}
        {:else}
          <span class="text-muted-foreground text-sm">{m.plan_hours_off()}</span>
        {/if}
        <Switch
          id="plan-day-{day}"
          aria-label={dayName(day)}
          checked={!!plan}
          onCheckedChange={(on) => set(day, on ? { ...DEFAULT_PLAN_DAY } : null)}
        />
      </div>
    </SettingsRow>
  {/each}
</SettingsGroup>
