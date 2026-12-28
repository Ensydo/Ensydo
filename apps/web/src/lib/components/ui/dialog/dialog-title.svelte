<script lang="ts">
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    variant,
    ...restProps
  }: DialogPrimitive.TitleProps & {
    /** `large`: over a whole editor or page; `quiet`: a small label over the one field */
    variant?: 'large' | 'quiet';
  } = $props();
</script>

<DialogPrimitive.Title
  bind:ref
  data-slot="dialog-title"
  class={cn(
    'text-base leading-none font-medium',
    variant === 'large' && 'text-lg font-semibold title-lg',
    variant === 'quiet' && 'text-muted-foreground text-sm font-semibold',
    className,
  )}
  {...restProps}
/>
