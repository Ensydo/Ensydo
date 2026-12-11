<script lang="ts">
  import { m } from '#lib/i18n.js';
  import Check from '@lucide/svelte/icons/check';
  import Flag from '@lucide/svelte/icons/flag';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { priority, PRIORITIES } from '#lib/priority.js';
  import { cn } from '#lib/utils.js';

  /** A flag button that sets a task's priority; with `chip`, the flag and its name. */
  let {
    value,
    onchange,
    chip = false,
    class: className = '',
  }: {
    value: number;
    onchange: (priority: number) => void;
    chip?: boolean;
    class?: string;
  } = $props();

  const current = $derived(priority(value));
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size={chip ? 'sm' : 'icon-sm'}
        class={className}
        aria-label={`${m.priority()}: ${current.label()}`}
        data-testid="priority"
      >
        <Flag class={cn(current.text, value && 'fill-current')} />
        {#if chip}{current.label()}{/if}
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end">
    {#each PRIORITIES as p (p.value)}
      <DropdownMenu.Item onSelect={() => onchange(p.value)}>
        <Flag class={cn(p.text, p.value && 'fill-current')} />
        <span class="flex-1">{p.label()}</span>
        {#if value === p.value}<Check class="size-4" />{/if}
      </DropdownMenu.Item>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
