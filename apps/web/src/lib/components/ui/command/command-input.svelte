<script lang="ts">
  import { Command as CommandPrimitive } from 'bits-ui';
  import * as InputGroup from '#lib/components/ui/input-group/index.js';
  import SearchIcon from '@lucide/svelte/icons/search';
  import { cn } from '#lib/utils.js';
  import type { Snippet } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    wrapperClass,
    sheet = false,
    value = $bindable(''),
    start,
    end,
    ...restProps
  }: CommandPrimitive.InputProps & {
    /** Around the field (its padding) */
    wrapperClass?: string;
    /** In a phone's sheet: taller, its text bigger, as round as the sheet's cards */
    sheet?: boolean;
    /** In the field before the text (after the search icon), e.g. filter chips */
    start?: Snippet;
    /** At the field's end, e.g. a button */
    end?: Snippet;
  } = $props();
</script>

<div data-slot="command-input-wrapper" class={cn('p-1 pb-0', wrapperClass)}>
  <InputGroup.Root
    class={cn(
      'bg-input/30 border-input/30 h-8! rounded-lg! shadow-none! *:data-[slot=input-group-addon]:pl-2!',
      sheet && 'h-12! *:data-[slot=input-group-addon]:pl-3! rounded-surface!',
    )}
  >
    <CommandPrimitive.Input
      {value}
      data-slot="command-input"
      class={cn(
        'w-full text-sm outline-hidden disabled:cursor-not-allowed disabled:opacity-50',
        sheet && 'text-base!',
        className,
      )}
      {...restProps}
    >
      {#snippet child({ props })}
        <InputGroup.Input {...props} bind:value bind:ref />
      {/snippet}
    </CommandPrimitive.Input>
    <InputGroup.Addon>
      <SearchIcon class="size-4 shrink-0 opacity-50" />
      {@render start?.()}
    </InputGroup.Addon>
    {#if end}
      <InputGroup.Addon align="inline-end">{@render end()}</InputGroup.Addon>
    {/if}
  </InputGroup.Root>
</div>
