<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** The circle after the last routine: makes a new one. `name`: the quiet word under it */
  let {
    name,
    class: className,
    ...rest
  }: Omit<HTMLButtonAttributes, 'name'> & { name: string } = $props();
</script>

<button
  type="button"
  class={cn(
    'group/new focus-ring-inset text-muted-foreground flex w-full flex-1 flex-col items-center rounded-md text-xs',
    className,
  )}
  {...rest}
>
  <span
    class="bg-muted group-hover/new:text-foreground flex size-12 shrink-0 items-center justify-center rounded-full"
    ><Plus class="size-5" aria-hidden="true" /></span
  >
  <span class="pt-1 pb-2">{name}</span>
</button>
