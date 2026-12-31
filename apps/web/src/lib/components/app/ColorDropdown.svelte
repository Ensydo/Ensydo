<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { colorBg, isCustomColor } from '#lib/colors.js';
  import { colorName } from '#lib/color-names.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ColorSwatches from './ColorSwatches.svelte';
  import SheetMenu from './SheetMenu.svelte';

  /**
   * A colour picked from a closed control: the colour as a swatch and its name; a press opens
   * the swatches (ColorSwatches) in a popover, on phones in the app's bottom sheet (as a tag's
   * colour). For settings rows, where the swatches in full took a block each (xMbQkXoD).
   */
  let {
    id,
    label,
    value,
    onchange,
    named = false,
    testid,
  }: {
    id: string;
    label: string;
    value: string | null;
    onchange: (color: string | null) => void;
    /** The row it's in says the label already */
    named?: boolean;
    testid?: string;
  } = $props();

  const { shell } = getWorkspace();
  const phone = $derived(shell.phone);
  let open = $state(false);
  const name = $derived(
    value === null ? m.no_colour() : isCustomColor(value) ? m.colour_custom() : colorName(value),
  );
</script>

{#snippet swatches(sheet: boolean)}
  <ColorSwatches
    {id}
    {label}
    {value}
    spread={sheet}
    titled={sheet}
    onchange={(c) => {
      onchange(c);
      // A custom colour stays open for its hue.
      if (!isCustomColor(c)) open = false;
    }}
  />
{/snippet}

{#snippet trigger(props: Record<string, unknown>)}
  <button
    {...props}
    type="button"
    class="border-input hover:bg-accent focus-ring data-[state=open]:bg-accent flex h-control-lg items-center gap-2 rounded-md border ps-2.5 pe-2 text-sm"
    aria-label={`${label}: ${name}`}
    data-testid={testid}
  >
    <span
      class={cn('size-4 shrink-0 rounded-full', value === null ? 'border' : colorBg(value))}
      data-testid="color-dropdown-swatch"
    ></span>
    <span class="truncate">{name}</span>
    <ChevronDown class="text-muted-foreground size-4 shrink-0" />
  </button>
{/snippet}

<div class="flex items-center gap-3">
  {#if !named}<span class="text-sm font-medium">{label}</span>{/if}
  {#if phone}
    {@render trigger({
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      onclick: () => (open = true),
    })}
    <SheetMenu bind:open title={label} testid={testid && `${testid}-sheet`} sheet>
      <div class="px-3 pb-1">{@render swatches(true)}</div>
    </SheetMenu>
  {:else}
    <Popover.Root bind:open>
      <Popover.Trigger>
        {#snippet child({ props })}{@render trigger(props)}{/snippet}
      </Popover.Trigger>
      <Popover.Content align="start" class="w-auto max-w-80">
        {@render swatches(false)}
      </Popover.Content>
    </Popover.Root>
  {/if}
</div>
