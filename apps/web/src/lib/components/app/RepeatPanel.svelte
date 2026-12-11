<script lang="ts">
  import { weekDays } from '#lib/format.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { withLast, type RepeatRule } from '@ensydo/core';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { addDays, localDate } from '#lib/dates.js';
  import {
    endLabel,
    isWorkdays,
    monthDay,
    nextLine,
    repeatSummary,
    repeatUnit,
    ruleDays,
    toggleDay,
    twoLetters,
    withDaily,
    withUnit,
    type RepeatUnit,
  } from '#lib/repeat-summary.js';
  import DueCalendar from './DueCalendar.svelte';
  import { cn } from '#lib/utils.js';

  /**
   * The date menu's repeat page (2vuEaFFg, the user's variant A): the rule in words with its next
   * dates, a unit to pick (Never · Day · Week · Month · Year), then only that unit's details and
   * every how many; below, how it counts, when it ends and the pause. `large` (the phone sheet)
   * only scales it.
   */
  let {
    value: stored,
    onchange: send,
    start = null,
    large = false,
  }: {
    /** The task's start date: the rule's weekday and day of month, and where a new end date starts from */
    start?: string | null;
    value: RepeatRule | null;
    onchange: (repeat: RepeatRule | null) => void;
    large?: boolean;
  } = $props();

  /**
   * The rule as last changed here, until the stored one is that rule: each change builds on it,
   * and the saves of the changes before it, coming back one by one, don't show meanwhile
   * (z782Reux: the unit built on the stored rule, still at every 1, while the interval's save was
   * under way; a count's field came and went with each save and lost what was typed in it).
   */
  let sent = $state<{ rule: RepeatRule | null } | null>(null);
  const sameRule = (a: RepeatRule | null, b: RepeatRule | null) =>
    JSON.stringify(a, a && Object.keys(a).sort()) === JSON.stringify(b, b && Object.keys(b).sort());
  const value = $derived(sent ? sent.rule : stored);
  $effect.pre(() => {
    if (sent && sameRule(sent.rule, stored)) sent = null;
  });
  function onchange(next: RepeatRule | null) {
    sent = { rule: next };
    send(next);
  }
  /** The rule with `changes`, as it was last changed here */
  function change(changes: Partial<RepeatRule>) {
    if (value) onchange({ ...value, ...changes });
  }

  /**
   * The unit picked here, while the rule is still in it: Week stays Week when its days come to
   * Mon–Fri (which on its own reads as Day's Weekdays).
   */
  let picked = $state<RepeatUnit | null>(null);
  const unit = $derived.by<RepeatUnit>(() => {
    if (picked === 'week' && value?.freq === 'weekly') return 'week';
    return repeatUnit(value);
  });
  const UNITS = [
    { unit: 'none', label: m.repeat_never() },
    { unit: 'day', label: m.repeat_unit_day() },
    { unit: 'week', label: m.repeat_unit_week() },
    { unit: 'month', label: m.repeat_unit_month() },
    { unit: 'year', label: m.repeat_unit_year() },
  ] as const;
  function pickUnit(u: RepeatUnit) {
    picked = u;
    if (u !== unit) onchange(withUnit(value, u));
  }

  const workdays = $derived(unit === 'day' && isWorkdays(value));
  // In the order the week runs.
  const WEEK = $derived(
    weekDays().map((d) => ({
      day: d,
      label: twoLetters(d),
      name: new Date(2026, 9, 11 + d).toLocaleDateString(intlLocale(), { weekday: 'long' }),
    })),
  );
  const days = $derived(value?.freq === 'weekly' ? ruleDays(value, start) : []);
  const startDay = $derived(value ? monthDay(value, start) : 1);

  const STEP = {
    daily: m.repeat_step_days,
    weekly: m.repeat_step_weeks,
    monthly: m.repeat_step_months,
    yearly: m.repeat_step_years,
  };
  function step(by: number) {
    if (!value) return;
    const interval = Math.min(999, Math.max(1, value.interval + by));
    if (interval !== value.interval) change({ interval });
  }

  function setFromDone(on: boolean) {
    if (!value) return;
    const next = { ...value };
    if (on) next.from = 'done';
    else delete next.from; // on schedule is the default, so old and new records look alike
    onchange(next);
  }

  let endOpen = $state(false);
  const end = $derived(
    value?.left !== undefined ? 'count' : value?.until !== undefined ? 'date' : 'never',
  );
  function setEnd(e: 'never' | 'date' | 'count') {
    if (!value || e === end) return;
    const next = { ...value };
    delete next.until;
    delete next.left;
    if (e === 'date') next.until = addDays(start ?? localDate(), 30);
    if (e === 'count') next.left = 5;
    onchange(next);
  }
  // The count on its own: Input resets what's typed in it whenever its value prop is worked out
  // again, and the rule is a new object with every save of the task (z782Reux: a save landing
  // between typing and leaving the field put the old number back, so nothing changed).
  const left = $derived(value?.left);

  function setPaused(paused: boolean) {
    if (!value) return;
    const next = { ...value };
    if (paused) next.paused = true;
    else delete next.paused; // not paused is the default, so old and new records look alike
    onchange(next);
  }

  const seg = $derived(
    cn(
      'focus-ring flex min-w-0 flex-1 items-center justify-center rounded-[calc(var(--radius-control)-2px)] px-1 font-medium whitespace-nowrap transition-colors',
      'aria-checked:bg-state aria-checked:text-state-foreground hover:not-aria-checked:bg-accent',
      large ? 'h-9 text-sm' : 'h-7 text-meta',
    ),
  );
  const track = 'bg-fill-quiet flex gap-0.5 rounded-control p-0.5';
  const row = $derived(
    cn('flex min-h-11 items-center gap-3 px-3 py-1.5 text-meta', large && 'min-h-12 text-row'),
  );
</script>

{#snippet segments(
  label: string,
  options: readonly { value: string; label: string }[],
  current: string,
  pick: (v: string) => void,
  testid?: string,
)}
  <div class={track} role="radiogroup" aria-label={label} data-testid={testid}>
    {#each options as o (o.value)}
      <button
        type="button"
        role="radio"
        aria-checked={current === o.value}
        class={seg}
        onclick={() => o.value !== current && pick(o.value)}
      >
        {o.label}
      </button>
    {/each}
  </div>
{/snippet}

<div class={cn('flex flex-col gap-2.5 p-3', large && 'gap-3 px-4 pt-2 pb-3')}>
  <div
    class={cn(
      'bg-fill-quiet flex flex-col gap-0.5 rounded-control px-3 py-2.5',
      large && 'px-3.5 py-3',
    )}
    data-testid="repeat-summary"
    aria-live="polite"
  >
    <span class={cn('font-title text-row', large && 'title-lg text-lg')}>
      {repeatSummary(value, start)}
    </span>
    <span class={cn('text-muted-foreground text-xs tabular-nums', large && 'text-meta')}>
      {nextLine(value, start)}
    </span>
  </div>

  {@render segments(
    m.repeat_label(),
    UNITS.map((u) => ({ value: u.unit, label: u.label })),
    unit,
    (u) => pickUnit(u as RepeatUnit),
    'repeat-unit',
  )}

  {#if value}
    {#if unit === 'day'}
      {@render segments(
        m.repeat_unit_day(),
        [
          { value: 'all', label: m.repeat_every_days({ count: 1 }) },
          { value: 'work', label: m.repeat_workdays() },
        ],
        workdays ? 'work' : 'all',
        (v) => onchange(withDaily(value, v === 'work')),
        'repeat-daily',
      )}
    {:else if unit === 'week'}
      <div class="grid grid-cols-7 gap-1" role="group" aria-label={m.repeat_on_these_days()}>
        {#each WEEK as d (d.day)}
          {@const on = days.includes(d.day)}
          <button
            type="button"
            class={cn(
              'focus-ring bg-fill-quiet aspect-square w-full max-w-10 justify-self-center rounded-full font-medium transition-colors',
              large ? 'text-sm' : 'max-w-8 text-meta',
              on ? 'bg-state text-state-foreground' : 'hover:bg-accent',
            )}
            aria-label={d.name}
            aria-pressed={on}
            onclick={() => {
              // Week stays Week when the days come to Mon–Fri.
              picked = 'week';
              if (value) onchange(toggleDay(value, d.day, start));
            }}
          >
            {d.label}
          </button>
        {/each}
      </div>
    {:else if unit === 'month'}
      {@render segments(
        m.repeat_unit_month(),
        [
          { value: 'date', label: m.repeat_on_day_n({ day: startDay }) },
          { value: 'last', label: m.repeat_monthly_last() },
        ],
        value.last ? 'last' : 'date',
        (v) => value && onchange(withLast(value, v === 'last')),
        'repeat-monthly',
      )}
    {/if}

    {#if !workdays}
      <div
        class={cn('flex items-center gap-2.5 text-meta', large && 'text-row')}
        role="group"
        aria-label={m.interval()}
      >
        <span>{m.repeat_every()}</span>
        <span class="bg-fill-quiet flex items-center rounded-control">
          <button
            type="button"
            class={cn(
              'focus-ring grid place-items-center rounded-control disabled:opacity-40 [&_svg]:size-4',
              large ? 'size-10' : 'size-8',
            )}
            aria-label={m.repeat_step_less()}
            disabled={value.interval <= 1}
            onclick={() => step(-1)}
          >
            <Minus />
          </button>
          <span
            class="min-w-6 text-center font-semibold tabular-nums"
            data-testid="repeat-interval"
          >
            {value.interval}
          </span>
          <button
            type="button"
            class={cn(
              'focus-ring grid place-items-center rounded-control disabled:opacity-40 [&_svg]:size-4',
              large ? 'size-10' : 'size-8',
            )}
            aria-label={m.repeat_step_more()}
            disabled={value.interval >= 999}
            onclick={() => step(1)}
          >
            <Plus />
          </button>
        </span>
        <span>{STEP[value.freq]({ count: value.interval })}</span>
      </div>
    {/if}

    <!-- Rows apart by a gap of the sheet's own colour, no lines (the mockup the user picked) -->
    <div class="flex flex-col gap-px overflow-hidden rounded-control">
      <label class={cn(row, 'bg-fill-quiet')}>
        <span class="flex min-w-0 flex-1 flex-col leading-tight">
          <span>{m.repeat_count_from_done()}</span>
          <span class={cn('text-muted-foreground text-xs', large && 'text-meta')}>
            {m.repeat_count_from_done_hint()}
          </span>
        </span>
        <Switch
          checked={value.from === 'done'}
          onCheckedChange={setFromDone}
          aria-label={m.repeat_count_from_done()}
          data-testid="repeat-mode"
        />
      </label>
      <div class="bg-fill-quiet flex flex-col">
        <button
          type="button"
          class={cn(row, 'focus-ring rounded-control text-start')}
          aria-expanded={endOpen}
          data-testid="repeat-ends"
          onclick={() => (endOpen = !endOpen)}
        >
          <span class="flex-1">{m.repeat_ends()}</span>
          <span class="text-muted-foreground flex items-center gap-1">
            {endLabel(value)}
            <ChevronRight class={cn('size-4 transition-transform', endOpen && 'rotate-90')} />
          </span>
        </button>
        {#if endOpen}
          <div class="flex flex-col gap-2 px-3 pb-2" data-testid="repeat-end">
            {@render segments(
              m.repeat_ends(),
              [
                { value: 'never', label: m.repeat_end_never() },
                { value: 'date', label: m.repeat_end_date() },
                { value: 'count', label: m.repeat_end_after_count() },
              ],
              end,
              (e) => setEnd(e as typeof end),
            )}
            {#if end === 'count'}
              <div class={cn('flex items-center gap-2 text-meta', large && 'text-row')}>
                <Input
                  type="number"
                  min="1"
                  max="9999"
                  class={cn('h-control-lg w-20 text-center text-meta', large && 'text-base')}
                  aria-label={m.repeat_end_times_label()}
                  value={left}
                  onchange={(e) => {
                    const n = Math.round(Number((e.currentTarget as HTMLInputElement).value));
                    if (n >= 1 && n <= 9999) change({ left: n });
                  }}
                />
                {m.repeat_end_times()}
              </div>
            {:else if end === 'date'}
              <div aria-label={m.repeat_end_date_label()}>
                <DueCalendar
                  value={value.until ?? null}
                  onpick={(d) => change({ until: d })}
                  {large}
                />
              </div>
            {/if}
          </div>
        {/if}
      </div>
      <div class="bg-fill-quiet flex flex-col">
        <label class={row}>
          <span class="flex-1">{m.repeat_pause()}</span>
          <Switch
            checked={value.paused === true}
            onCheckedChange={setPaused}
            aria-label={m.repeat_pause()}
            data-testid="repeat-paused"
          />
        </label>
        {#if value.paused}
          <p class={cn('text-muted-foreground px-3 pb-2.5 text-xs', large && 'text-meta')}>
            {m.repeat_paused_hint()}
          </p>
        {/if}
      </div>
    </div>
  {/if}
</div>
