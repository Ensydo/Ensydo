<script lang="ts">
  import { MenuRow } from '#lib/components/ui/menu-row/index.js';
  import type { HabitAmount, HabitOften, Period, RoutineKind } from '@ensydo/kernel';
  import Check from '@lucide/svelte/icons/check';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Select from '#lib/components/ui/select/index.js';
  import { weekDays } from '#lib/format.svelte.js';
  import { intlLocale, m } from '#lib/i18n.js';
  import { maxDayCount, OFTEN_PRESETS, presetOf } from '#lib/routine-editor.js';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's How often (Limit for Avoid), as the task Repeat menu (RepeatPanel): its kind's
   * presets, then Custom… with the shapes the kind can have: N times a day / week / month, every
   * N days / weeks (months), on schedule or after it's done, or on some weekdays. Avoid sets a
   * limit (times, from 0). A chore has Do's shapes, every N after it's done
   * by default.
   */
  let {
    kind,
    value,
    amount,
    custom = $bindable(false),
    large = false,
    onchange,
  }: {
    kind: RoutineKind;
    value: HabitOften;
    /** How much: a day's count × its target stays within what a check-in holds */
    amount: HabitAmount;
    /** Custom… is open (also when the value is no preset) */
    custom?: boolean;
    large?: boolean;
    onchange: (often: HabitOften) => void;
  } = $props();

  const preset = $derived(presetOf(kind, value));
  const key = $derived(custom || !preset ? 'custom' : preset.id);

  type Shape = 'times' | 'every' | 'days';
  const SHAPES = $derived<{ id: Shape; label: string }[]>(
    kind !== 'avoid'
      ? [
          { id: 'times', label: m.often_shape_times() },
          { id: 'every', label: m.often_shape_every() },
          { id: 'days', label: m.often_shape_days() },
        ]
      : [],
  );
  /** The shape picked here (seven days picked stay On days), else the value's */
  let picked = $state<Shape | null>(null);
  const shape = $derived<Shape>(
    picked ??
      (value.type === 'every'
        ? 'every'
        : value.per === 'day' && value.days && value.days.length < 7
          ? 'days'
          : 'times'),
  );

  function pick(id: string) {
    custom = id === 'custom';
    picked = null;
    const p = OFTEN_PRESETS[kind].find((x) => x.id === id);
    if (p) onchange(p.often);
  }
  function setShape(s: Shape) {
    if (s === shape) return;
    picked = s;
    if (s === 'every')
      onchange({ type: 'every', n: 2, unit: 'day', from: kind === 'chore' ? 'done' : 'schedule' });
    else if (s === 'days') onchange({ type: 'times', per: 'day', count: 1, days: [1, 3, 5] });
    else onchange({ type: 'times', per: 'week', count: 3 });
  }

  /** The count's range: Avoid from 0 (never); a day's count × target within a check-in */
  const minCount = $derived(kind === 'avoid' ? 0 : 1);
  const maxCount = $derived(
    value.type === 'times' && value.per === 'day' ? Math.min(99, maxDayCount(amount)) : 99,
  );
  const PERS = [
    { value: 'day', label: m.often_per_day() },
    { value: 'week', label: m.often_per_week() },
    { value: 'month', label: m.often_per_month() },
  ] as const;
  /** The unit as the number before it has it: 1 day, 2 days */
  const every = $derived({ count: value.type === 'every' ? value.n : 2 });
  const UNITS = $derived([
    { value: 'day', label: m.repeat_step_days(every) },
    { value: 'week', label: m.repeat_step_weeks(every) },
    { value: 'month', label: m.repeat_step_months(every) },
  ]);
  const WEEK = $derived(
    weekDays().map((d) => ({
      day: d,
      label: new Date(2026, 9, 11 + d).toLocaleDateString(intlLocale(), { weekday: 'narrow' }),
      name: new Date(2026, 9, 11 + d).toLocaleDateString(intlLocale(), { weekday: 'long' }),
    })),
  );
  /** A number typed, applied as typed (a popover closed before the field's change keeps it) */
  const typed = (e: Event, min: number, max: number) => {
    const raw = (e.currentTarget as HTMLInputElement).value;
    const n = Math.round(Number(raw));
    return raw !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  /** Leaving the field: within `min` and `max`; nothing typed puts `back` again */
  const settle = (e: Event, min: number, max: number, back: number) => {
    const el = e.currentTarget as HTMLInputElement;
    const n = Math.round(Number(el.value));
    const v = el.value !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : back;
    el.value = String(v);
    return v;
  };
  function setCount(e: Event, done = false) {
    if (value.type !== 'times') return;
    const n = done ? settle(e, minCount, maxCount, value.count) : typed(e, minCount, maxCount);
    if (n !== null && n !== value.count) onchange({ ...value, count: n });
  }
  function setPer(per: Period) {
    if (value.type !== 'times') return;
    const count = per === 'day' ? Math.min(value.count, maxDayCount(amount)) : value.count;
    onchange({ type: 'times', per, count });
  }
  function setN(e: Event, done = false) {
    if (value.type !== 'every') return;
    const n = done ? settle(e, 1, 999, value.n) : typed(e, 1, 999);
    if (n !== null && n !== value.n) onchange({ ...value, n });
  }
  function toggleDay(day: number) {
    if (value.type !== 'times') return;
    const days = value.days ?? [];
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort();
    // At least one day; all seven are every day
    if (next.length) onchange({ type: 'times', per: 'day', count: 1, days: next });
  }
  const field = $derived(cn('h-control-lg text-meta', large && 'text-base'));
  const words = $derived(cn('text-meta flex items-center gap-2', large && 'text-row'));
</script>

<div
  class="flex flex-col"
  role="radiogroup"
  aria-label={kind === 'avoid' ? m.routine_limit() : m.routine_often()}
  data-testid="routine-often"
>
  {#each [...OFTEN_PRESETS[kind].map( (p) => ({ id: p.id, label: p.label() }) ), { id: 'custom', label: m.repeat_custom() }] as p (p.id)}
    <MenuRow
      role="radio"
      aria-checked={key === p.id}
      {large}
      chosen={key === p.id}
      onclick={() => pick(p.id)}
    >
      <span class="min-w-0 flex-1 truncate">{p.label}</span>
      {#if key === p.id}<Check class="text-primary-text ms-auto" />{/if}
    </MenuRow>
  {/each}
</div>

{#if key === 'custom'}
  <div
    class={cn('mt-1 flex flex-col gap-3 border-t px-2 pt-3 pb-2', large && 'px-3')}
    data-testid="routine-often-custom"
  >
    {#if SHAPES.length}
      <div class="grid grid-cols-3 gap-1" role="group" aria-label={m.often_shape()}>
        {#each SHAPES as s (s.id)}
          <Button
            variant={shape === s.id ? 'default' : 'outline'}
            size={large ? 'choice-lg' : 'choice'}
            class="w-full"
            aria-pressed={shape === s.id}
            onclick={() => setShape(s.id)}
          >
            {s.label}
          </Button>
        {/each}
      </div>
    {/if}

    {#if value.type === 'times' && shape === 'times'}
      <div class={words}>
        {#if kind === 'avoid'}{m.often_at_most()}{/if}
        <Input
          type="number"
          min={minCount}
          max={maxCount}
          class={cn(field, 'w-16 text-center')}
          aria-label={m.often_count()}
          value={value.count}
          oninput={(e) => setCount(e)}
          onchange={(e) => setCount(e, true)}
        />
        <Select.Root type="single" value={value.per} onValueChange={(p) => setPer(p as Period)}>
          <Select.Trigger class={field} aria-label={m.often_per()}>
            {PERS.find((p) => p.value === value.per)?.label}
          </Select.Trigger>
          <Select.Content>
            {#each PERS as p (p.value)}
              <Select.Item value={p.value} label={p.label} />
            {/each}
          </Select.Content>
        </Select.Root>
      </div>
    {:else if value.type === 'every'}
      <div class={words}>
        {m.repeat_every()}
        <Input
          type="number"
          min="1"
          max="999"
          class={cn(field, 'w-16 text-center')}
          aria-label={m.interval()}
          value={value.n}
          oninput={(e) => setN(e)}
          onchange={(e) => setN(e, true)}
        />
        <Select.Root
          type="single"
          value={value.unit}
          onValueChange={(u) => value.type === 'every' && onchange({ ...value, unit: u as Period })}
        >
          <Select.Trigger class={field} aria-label={m.unit()}>
            {UNITS.find((u) => u.value === value.unit)?.label}
          </Select.Trigger>
          <Select.Content>
            {#each UNITS as u (u.value)}
              <Select.Item value={u.value} label={u.label} />
            {/each}
          </Select.Content>
        </Select.Root>
      </div>
      {#if kind !== 'avoid'}
        <div class="grid grid-cols-2 gap-1" role="group" aria-label={m.repeat_mode()}>
          {#each [{ from: 'schedule', label: m.repeat_on_schedule() }, { from: 'done', label: m.often_after_done() }] as const as o (o.from)}
            <Button
              variant={value.from === o.from ? 'default' : 'outline'}
              size={large ? 'choice-lg' : 'choice'}
              class="w-full"
              aria-pressed={value.from === o.from}
              onclick={() => value.type === 'every' && onchange({ ...value, from: o.from })}
            >
              {o.label}
            </Button>
          {/each}
        </div>
      {/if}
    {:else if value.type === 'times'}
      <div class="grid grid-cols-7 gap-1" role="group" aria-label={m.repeat_on_these_days()}>
        {#each WEEK as d (d.day)}
          {@const on = value.days?.includes(d.day) ?? false}
          <Button
            variant={on ? 'default' : 'outline'}
            size="lg"
            class="w-full px-0"
            aria-label={d.name}
            aria-pressed={on}
            onclick={() => toggleDay(d.day)}
          >
            {d.label}
          </Button>
        {/each}
      </div>
    {/if}
  </div>
{/if}
