<script lang="ts">
  import { planDay } from '#lib/billing.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';

  /**
   * The free trial's days as a bar (T0GEFYhj): how many are left, and its first and last day.
   * "Your free trial has started" and Settings › Plan.
   */
  let {
    left,
    since,
    until,
    progress,
  }: { left: number; since: string; until: string; progress: number } = $props();
</script>

<div class="flex flex-col gap-2" data-testid="trial-days">
  <div class="flex items-baseline justify-between gap-3">
    <span class="font-medium">{m.trial_free()}</span>
    <span class="text-primary-text text-sm font-semibold tabular-nums" data-testid="trial-days-left"
      >{m.trial_days_left({ days: left })}</span
    >
  </div>
  <div
    class="bg-foreground/10 h-1.5 overflow-hidden rounded-full"
    role="progressbar"
    aria-label={m.trial_free()}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(progress * 100)}
  >
    <div class="bg-primary h-full rounded-full" style:width="{Math.max(2, progress * 100)}%"></div>
  </div>
  <div class="text-muted-foreground flex justify-between gap-3 text-xs tabular-nums">
    <span>{m.trial_since({ date: planDay(since, intlLocale()) })}</span>
    <span>{m.trial_until({ date: planDay(until, intlLocale()) })}</span>
  </div>
</div>
