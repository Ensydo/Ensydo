<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { dayProgress, MAX_DAY_AMOUNT } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import type { CheckinChange } from '#lib/habits.js';
  import { m } from '#lib/i18n.js';
  import { addSteps, amountText, ofText, unitWord } from '#lib/routine-view.js';
  import type { Habit } from '#lib/tasks.js';

  /**
   * A routine's Add sheet for a day (4hmBGNL8), and a day's editor in its calendars: how far the
   * day is ("12 / 20 pages"), one step less, step buttons (+5 +10 +20), All (the day's goal) and
   * a number field for any amount; a Do routine's day can be skipped. Avoid counts slips, so it
   * has no All. Never past MAX_DAY_AMOUNT.
   */
  let {
    habit,
    date,
    open,
    onchange,
  }: {
    habit: Habit;
    date: string;
    /** What it's in is open: false from the moment that goes */
    open: boolean;
    onchange: (change: CheckinChange) => void;
  } = $props();

  const r = $derived(habit.routine);
  const day = $derived(habit.data.checkins[date]);
  const amount = $derived(day?.count ?? 0);
  const skipped = $derived(!!day?.skipped);
  const need = $derived(dayProgress(habit.data, date).need);
  const step = $derived(Math.max(1, r.amount.step));
  const unit = $derived(r.amount.unit);
  /** In a unit of its own (pages, min): step buttons and a number field */
  const amounts = $derived(unit !== 'times');
  const shown = $derived(
    r.kind === 'avoid'
      ? amountText(amount, unit)
      : unit === 'times'
        ? `${amount}/${need}`
        : ofText(amount, need, unit),
  );
  const set = (n: number) =>
    onchange({ count: Math.max(0, Math.min(MAX_DAY_AMOUNT, Math.round(n))), skipped: false });

  /**
   * The number field: what's typed, applied on Enter or leaving it (Done, a tap beside the sheet);
   * Skip, the dialog's X and what closes it otherwise (Escape, back, a swipe down) drop it.
   */
  let typed = $derived(String(amount));
  /** The last press was on one that drops it */
  let drops = false;
  let root = $state<HTMLElement>();
  function leave() {
    if (open && !drops) apply();
    else typed = String(amount);
  }
  function apply() {
    const n = Number(typed);
    if (typed.trim() !== '' && Number.isFinite(n) && n !== amount) set(n);
    else typed = String(amount);
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => {
    if (!(e.target instanceof Element)) return;
    drops = !!e.target.closest('[data-drops-typed], [data-slot="dialog-close"]');
    // Beside what it's in: counted at the press, as Safari leaves the field focused on a tap there
    // and what it's in is gone by the time it's blurred.
    const around = root?.closest(
      '[data-sheet], [data-slot="dialog-content"], [data-slot="popover-content"]',
    );
    if (open && around && !around.contains(e.target)) apply();
  }}
  onkeydowncapture={() => (drops = false)}
/>

<div bind:this={root} class="flex flex-col gap-2" data-testid="routine-amount">
  <div class="flex items-center justify-between gap-2">
    <Button
      variant="outline"
      size="icon-round"
      aria-label={amounts
        ? m.routine_card_less({ amount: amountText(step, unit) })
        : m.habit_remove_one()}
      disabled={amount === 0}
      onclick={() => set(amount - step)}
    >
      <Minus />
    </Button>
    <span
      class="text-foreground text-lg font-semibold tabular-nums"
      aria-live="polite"
      data-testid="habit-day-count">{shown}</span
    >
    <Button
      variant="outline"
      size="icon-round"
      aria-label={amounts
        ? m.routine_card_more({ amount: amountText(step, unit) })
        : m.habit_one_more()}
      disabled={amount >= MAX_DAY_AMOUNT}
      onclick={() => set(amount + step)}
    >
      <Plus />
    </Button>
  </div>
  {#if amounts}
    <div class="flex gap-1">
      {#each addSteps(step) as n (n)}
        <Button
          variant="outline"
          size="sm"
          ink
          class="flex-1 tabular-nums"
          disabled={amount >= MAX_DAY_AMOUNT}
          data-testid="routine-add-step"
          onclick={() => set(amount + n)}>+{n}</Button
        >
      {/each}
    </div>
    <label class="text-muted-foreground flex items-center gap-2 text-xs">
      <span class="shrink-0">{m.routine_card_amount()}</span>
      <Input
        type="text"
        inputmode="numeric"
        class="text-foreground flex-1 tabular-nums"
        bind:value={typed}
        data-testid="routine-amount-field"
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            apply();
          }
        }}
        onblur={leave}
      />
      <span class="shrink-0">{unitWord(unit, Number(typed) || 0)}</span>
    </label>
  {/if}
  {#if r.kind !== 'avoid'}
    <div class="flex gap-1">
      {#if r.kind === 'build'}
        <Button
          variant="muted"
          size="sm"
          class="flex-1"
          data-drops-typed
          onclick={() => {
            typed = String(amount);
            onchange({ count: 0, skipped: !skipped });
          }}
        >
          {skipped ? m.habit_unskip_day() : m.habit_skip_day()}
        </Button>
      {/if}
      <Button
        variant="ghost"
        size="sm"
        class="flex-1"
        disabled={amount >= need}
        data-testid="routine-add-all"
        onclick={() => set(need)}
      >
        {m.habit_day_all({ count: need })}
      </Button>
    </div>
  {/if}
</div>
