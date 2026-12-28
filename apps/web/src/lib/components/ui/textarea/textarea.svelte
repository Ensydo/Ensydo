<script lang="ts">
  import { cn, type WithElementRef, type WithoutChildren } from '#lib/utils.js';
  import type { HTMLTextareaAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    value = $bindable(),
    tall = false,
    code = false,
    bare = false,
    class: className,
    'data-slot': dataSlot = 'textarea',
    ...restProps
  }: WithoutChildren<WithElementRef<HTMLTextareaAttributes>> & {
    /** Room for a few sentences from the start: a form's one text */
    tall?: boolean;
    /** For what's pasted in to be read (an import): fixed-width and small */
    code?: boolean;
    /** No edge or fill of its own, in a frame that has them: an answer */
    bare?: boolean;
  } = $props();
</script>

<textarea
  bind:this={ref}
  data-slot={dataSlot}
  class={cn(
    'border-input dark:bg-input/30 focus-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 disabled:bg-input/50 dark:disabled:bg-input/80 rounded-lg border bg-transparent px-2.5 py-2 text-base transition-colors aria-invalid:ring-3 md:text-sm flex field-sizing-content min-h-16 w-full outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
    tall && 'min-h-28',
    code && 'min-h-24 font-mono text-sm md:text-meta',
    bare && 'min-h-12 resize-none border-0 bg-transparent! [--focus-color:transparent]',
    className,
  )}
  bind:value
  {...restProps}></textarea>
