<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '#lib/utils.js';

  /**
   * A checklist line's text, and the field that adds one: a long one wraps, all of it shows. Its
   * text centred in a one-line row: (row − 1.2 lines) / 2 above and below. A `line` hides its row's
   * grip while it's being written (`peer/field`); `done`: ticked off; `covered`: its text is shown by
   * a `ChecklistText` before it, it only takes the focus
   */
  let {
    ref = $bindable(),
    value = $bindable(),
    line = false,
    done = false,
    covered = false,
    class: className,
    ...rest
  }: WithElementRef<HTMLTextareaAttributes, HTMLTextAreaElement> & {
    line?: boolean;
    done?: boolean;
    covered?: boolean;
  } = $props();
</script>

<textarea
  bind:this={ref}
  bind:value
  rows="1"
  class={cn(
    'placeholder:text-muted-foreground field-sizing-content min-w-0 flex-1 resize-none bg-transparent py-[0.5625rem] text-row leading-[1.2] font-normal wrap-anywhere outline-none md:py-2 md:text-check',
    line && 'peer/field',
    // Done reads muted, like a finished task or subtask (one convention, D3Z5jj6w).
    // Open ones at 82 % ink: a step quieter than the title.
    line && (done ? 'text-muted-foreground' : 'text-foreground'),
    covered && 'pointer-events-none absolute size-px overflow-hidden p-0 opacity-0 md:p-0',
    className,
  )}
  {...rest}></textarea>
