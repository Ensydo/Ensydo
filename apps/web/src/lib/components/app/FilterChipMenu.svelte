<script lang="ts" generics="T extends string">
  import type { Snippet } from 'svelte';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Check from '@lucide/svelte/icons/check';
  import Minus from '@lucide/svelte/icons/minus';
  import { cyclePick, type AssigneePick } from '@ensydo/kernel';
  import { chip } from '#lib/chip.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import SheetMenu from './SheetMenu.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';

  /** A set of chosen options, or anything that acts like one (the filter bar's tags) */
  interface ChosenSet<T> {
    has(id: T): boolean;
    add(id: T): unknown;
    delete(id: T): unknown;
    clear(): void;
  }

  /** Options that go round three states: anything with a map's get/set/delete/clear */
  interface PickMap<T> {
    get(id: T): AssigneePick | undefined;
    set(id: T, pick: AssigneePick): unknown;
    delete(id: T): unknown;
    clear(): void;
  }
  const isPickMap = <T,>(c: ChosenSet<T> | PickMap<T>): c is PickMap<T> => 'get' in c;

  /**
   * One filter as one chip (Activity): its name until something is chosen, then what's chosen
   * ("Agents +2"). It opens the choices, several at a time: a menu on desktop, a sheet on phones
   * (both stay open), with "All" at the top to let them all go. Options can be nested (`depth`).
   * In the lists' filter bar (Assigned to) it's `quiet` like the bar's other chips: plain text until
   * something is chosen.
   *
   * In the filter bar's Tags it's the chosen tags (a task needs all of them).
   *
   * Given a map instead of a set (`chosen`), an option goes round three states as it's chosen
   * again: taken in (✓), left out (−, struck through; the chip says "Not …"), and off. The menu says
   * so in a line at its end.
   */
  let {
    label,
    options,
    chosen,
    phone,
    testid,
    icon,
    optionIcon,
    quiet = false,
    onbeforechange,
  }: {
    label: string;
    /** `notLabel`: what the chip says while it's left out (else "Not <label>") */
    /** `count`: how many tasks have it, shown after its name */
    options: { id: T; label: string; notLabel?: string; depth?: number; count?: number }[];
    /** The options chosen (a set, or anything that acts like one); a map: taken in or left out */
    chosen: ChosenSet<T> | PickMap<T>;
    phone: boolean;
    testid: string;
    /** The filter's icon, before its name (and before what's chosen when options have none) */
    icon?: typeof ChevronDown;
    /** An option's icon or avatar */
    optionIcon?: Snippet<[T]>;
    /** Looks like the filter bar's chips */
    quiet?: boolean;
    /** Right before the choice changes (to mark the rows' fold) */
    onbeforechange?: () => void;
  } = $props();

  let sheetOpen = $state(false);
  const cycles = $derived(isPickMap(chosen));
  const pickOf = (id: T): AssigneePick | undefined =>
    isPickMap(chosen) ? chosen.get(id) : chosen.has(id) ? 'in' : undefined;
  // Those taken in first: the chip names the first one.
  const picked = $derived([
    ...options.filter((o) => pickOf(o.id) === 'in'),
    ...options.filter((o) => pickOf(o.id) === 'out'),
  ]);
  const on = $derived(picked.length > 0);

  function toggle(id: T) {
    onbeforechange?.();
    if (isPickMap(chosen)) {
      const next = cyclePick(chosen.get(id));
      if (next) chosen.set(id, next);
      else chosen.delete(id);
    } else if (chosen.has(id)) chosen.delete(id);
    else chosen.add(id);
  }

  function clear() {
    if (!on) return;
    onbeforechange?.();
    chosen.clear();
  }

  const chipClass = $derived(
    cn(
      chip(phone),
      'focus-ring cursor-pointer',
      quiet
        ? on
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground bg-transparent'
        : on && 'bg-accent text-foreground ring-foreground/25 ring-1',
    ),
  );
  /** Nested options step in, a step per level (three at most). */
  const indent = (o: { depth?: number }) =>
    (phone ? ['', 'pl-8', 'pl-13', 'pl-18'] : ['', 'pl-6', 'pl-10', 'pl-14'])[
      Math.min(o.depth ?? 0, 3)
    ];
</script>

{#snippet face()}
  {@const first = picked[0]}
  {#if first && optionIcon}
    {@render optionIcon(first.id)}
  {:else if icon}
    {@const Icon = icon}
    <Icon class="shrink-0" aria-hidden="true" />
  {/if}
  {#if first}
    <span class="truncate"
      >{pickOf(first.id) === 'out'
        ? (first.notLabel ?? m.filter_not({ name: first.label }))
        : first.label}</span
    >
    {#if picked.length > 1}<span class="text-muted-foreground">+{picked.length - 1}</span>{/if}
  {:else}
    <span class="truncate">{label}</span>
  {/if}
  <ChevronDown class="size-3.5 shrink-0 opacity-50" aria-hidden="true" />
{/snippet}

{#snippet hint()}
  <p
    class={cn('text-muted-foreground', phone ? 'px-3 py-2 text-sm' : 'px-2 py-1.5 text-xs')}
    data-testid="{testid}-hint"
  >
    {m.filter_exclude_hint()}
  </p>
{/snippet}

{#if phone}
  <button
    type="button"
    class={chipClass}
    aria-haspopup="dialog"
    aria-label={label}
    data-testid={testid}
    data-on={on || undefined}
    onclick={() => (sheetOpen = true)}
  >
    {@render face()}
  </button>
  <SheetMenu bind:open={sheetOpen} title={label} testid="{testid}-sheet">
    <SheetMenuItem checked={!on} onclick={clear} testid="{testid}-all">
      {m.filter_all()}
    </SheetMenuItem>
    {#each options as o (o.id)}
      {@const pick = pickOf(o.id)}
      <SheetMenuItem
        checked={pick === 'in'}
        left={pick === 'out'}
        onclick={() => toggle(o.id)}
        testid="{testid}-option"
        class={indent(o)}
      >
        {#snippet icon()}{@render optionIcon?.(o.id)}{/snippet}
        <span class="flex min-w-0 items-baseline gap-2">
          <span class="min-w-0 flex-1 truncate">{o.label}</span>
          {#if o.count}<span
              class="text-muted-foreground shrink-0 text-end text-xs tabular-nums no-underline"
              data-testid="{testid}-count">{o.count}</span
            >{/if}
        </span>
      </SheetMenuItem>
    {/each}
    {#if cycles}{@render hint()}{/if}
  </SheetMenu>
{:else}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          type="button"
          class={chipClass}
          aria-label={label}
          data-testid={testid}
          data-on={on || undefined}
        >
          {@render face()}
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="start" class="max-h-80 min-w-48 overflow-y-auto">
      <DropdownMenu.CheckboxItem checked={!on} onCheckedChange={clear} data-testid="{testid}-all">
        {m.filter_all()}
      </DropdownMenu.CheckboxItem>
      <DropdownMenu.Separator />
      {#each options as o (o.id)}
        {#if cycles}
          <!-- Three states: a plain item with its own mark (a checkbox item's own state would
               go its own way between the states). -->
          {@const pick = pickOf(o.id)}
          <DropdownMenu.Item
            closeOnSelect={false}
            onSelect={() => toggle(o.id)}
            class={cn('pr-8', indent(o))}
          >
            {#snippet child({ props })}
              <div
                {...props}
                role="menuitemcheckbox"
                aria-checked={pick === 'in' ? 'true' : pick === 'out' ? 'mixed' : 'false'}
                data-testid="{testid}-option"
                data-pick={pick}
              >
                {@render optionIcon?.(o.id)}
                <span
                  class={cn(
                    'min-w-0 flex-1 truncate',
                    pick === 'out' && 'text-muted-foreground line-through',
                  )}>{o.label}</span
                >
                {#if o.count}<span
                    class="text-muted-foreground shrink-0 text-end text-xs tabular-nums"
                    data-testid="{testid}-count">{o.count}</span
                  >{/if}
                <span class="pointer-events-none absolute right-3 flex items-center justify-center">
                  {#if pick === 'in'}<Check />{:else if pick === 'out'}<Minus />{/if}
                </span>
              </div>
            {/snippet}
          </DropdownMenu.Item>
        {:else}
          <DropdownMenu.CheckboxItem
            checked={pickOf(o.id) === 'in'}
            onCheckedChange={() => toggle(o.id)}
            class={indent(o)}
            data-testid="{testid}-option"
          >
            {@render optionIcon?.(o.id)}
            <span class="min-w-0 flex-1 truncate">{o.label}</span>
            {#if o.count}<span
                class="text-muted-foreground shrink-0 text-end text-xs tabular-nums"
                data-testid="{testid}-count">{o.count}</span
              >{/if}
          </DropdownMenu.CheckboxItem>
        {/if}
      {/each}
      {#if cycles}
        <DropdownMenu.Separator />
        {@render hint()}
      {/if}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}
