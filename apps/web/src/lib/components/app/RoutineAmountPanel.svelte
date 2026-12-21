<script lang="ts">
  import {
    AMOUNT_UNITS,
    defaultStep,
    MAX_DAY_AMOUNT,
    type HabitAmount,
    type HabitOften,
  } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { m } from '#lib/i18n.js';
  import { fitAmount, maxTarget, unitLabel } from '#lib/routine-editor.js';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's How much (GJmdMsRM): a target, its unit (times, pages, min, km, glasses, ml or
   * the user's own word) and how much a tap adds. "Times a day" is an amount in times, so a plain
   * routine is once. A day's target × its count stays within what a check-in holds (MAX_DAY_AMOUNT).
   */
  let {
    value,
    often,
    large = false,
    onchange,
  }: {
    value: HabitAmount;
    often: HabitOften;
    large?: boolean;
    onchange: (amount: HabitAmount) => void;
  } = $props();

  const max = $derived(maxTarget(often));
  const known = (u: string) => (AMOUNT_UNITS as readonly string[]).includes(u);
  /** The user's own word, as typed (kept while a known unit is picked, to come back to) */
  let own = $state('');
  $effect.pre(() => {
    if (!known(value.unit)) own = value.unit;
  });

  const set = (a: Partial<HabitAmount>) => onchange(fitAmount({ ...value, ...a }, often));
  function setUnit(unit: string) {
    if (unit === value.unit) return;
    // A sensible step for a unit picked (5 pages, 250 ml); an own word keeps the step
    set(known(unit) ? { unit, step: defaultStep(unit) } : { unit });
  }
  /** A number typed: applied as typed (a popover closed before the field's change keeps it) */
  const typed = (e: Event, top: number) => {
    const raw = (e.currentTarget as HTMLInputElement).value;
    const n = Math.round(Number(raw));
    return raw !== '' && Number.isFinite(n) && n >= 1 && n <= top ? n : null;
  };
  /** Leaving the field: what's typed, within 1 and `top`; nothing typed puts `back` again */
  const settle = (e: Event, top: number, back: number) => {
    const el = e.currentTarget as HTMLInputElement;
    const n = Math.round(Number(el.value));
    const v = el.value !== '' && Number.isFinite(n) ? Math.min(top, Math.max(1, n)) : back;
    el.value = String(v);
    return v;
  };
  const field = $derived(cn('h-control-lg text-meta', large && 'text-base'));
  const words = $derived(cn('text-meta flex items-center gap-2', large && 'text-row'));
</script>

<div class={cn('flex flex-col gap-3 px-2 py-2', large && 'px-3')} data-testid="routine-amount">
  <label class={words}>
    <span class="flex-1">{m.amount_target()}</span>
    <Input
      type="number"
      min="1"
      {max}
      class={cn(field, 'w-24 text-center')}
      value={value.target}
      data-testid="amount-target"
      oninput={(e) => {
        const n = typed(e, max);
        if (n !== null && n !== value.target) set({ target: n });
      }}
      onchange={(e) => set({ target: settle(e, max, value.target) })}
    />
  </label>

  <div class="flex flex-col gap-1.5" role="radiogroup" aria-label={m.amount_unit()}>
    <span class={cn('text-muted-foreground text-xs', large && 'text-sm')}>{m.amount_unit()}</span>
    <div class="grid grid-cols-3 gap-1">
      {#each AMOUNT_UNITS as u (u)}
        <Button
          variant={value.unit === u ? 'default' : 'outline'}
          size="lg"
          class={cn('text-meta w-full px-2', large && 'text-base')}
          role="radio"
          aria-checked={value.unit === u}
          onclick={() => setUnit(u)}
        >
          {unitLabel(u)}
        </Button>
      {/each}
    </div>
    <Input
      class={cn(field, !known(value.unit) && 'border-state')}
      placeholder={m.amount_own_unit()}
      aria-label={m.amount_own_unit()}
      maxlength={20}
      bind:value={own}
      oninput={() => setUnit(own.trim() || 'times')}
    />
  </div>

  <label class={words}>
    <span class="flex-1">{m.amount_step()}</span>
    <Input
      type="number"
      min="1"
      max={MAX_DAY_AMOUNT}
      class={cn(field, 'w-24 text-center')}
      value={value.step}
      data-testid="amount-step"
      oninput={(e) => {
        const n = typed(e, MAX_DAY_AMOUNT);
        if (n !== null && n !== value.step) set({ step: n });
      }}
      onchange={(e) => set({ step: settle(e, MAX_DAY_AMOUNT, value.step) })}
    />
  </label>
  {#if value.target >= max}
    <p class={cn('text-muted-foreground text-xs', large && 'text-meta')} data-testid="amount-max">
      {m.amount_max({ max: max })}
    </p>
  {/if}
</div>
