<script lang="ts">
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
  import Check from '@lucide/svelte/icons/check';
  import type { Choice } from '#lib/list-sheet.svelte.js';

  /**
   * The ⋯ sheet: a choice's options as rows, the one in use ticked in the accent. `multi`: each
   * on or off.
   */
  let {
    choices,
    value,
    set,
    label,
    multi = false,
    indent = false,
    testid = '',
  }: {
    choices: Choice[];
    value: string | string[];
    set: (v: string) => void;
    label: string;
    multi?: boolean;
    indent?: boolean;
    testid?: string;
  } = $props();
  const on = (v: string) => (Array.isArray(value) ? value.includes(v) : value === v);
</script>

<div
  class="flex shrink-0 flex-col"
  role={multi ? 'group' : 'radiogroup'}
  aria-label={label}
  data-testid={testid || undefined}
>
  {#each choices as c (c.value)}
    {@const yes = on(c.value)}
    <TouchRow
      chosen={yes}
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={yes}
      class={indent ? 'ps-10' : undefined}
      onclick={() => set(c.value)}
    >
      {#if c.icon}<c.icon class="size-4.5 shrink-0" />{/if}
      <span class="min-w-0 flex-1 truncate">{c.label}</span>
      {#if yes}<Check class="size-4.5 shrink-0" />{/if}
    </TouchRow>
  {/each}
</div>
