<script lang="ts">
  import { Command as CommandPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    children,
    tall = false,
    class: className,
    ...restProps
  }: CommandPrimitive.ListProps & {
    /** The search dialog's: most of the screen, with the app's thin scrollbar, so it shows there's
     * more (a list hides its own) */
    tall?: boolean;
  } = $props();
</script>

<CommandPrimitive.List
  bind:ref
  data-slot="command-list"
  class={cn(
    'no-scrollbar max-h-72 scroll-py-1 outline-none overflow-x-hidden overflow-y-auto',
    tall && 'max-h-[min(36rem,65dvh)] [scrollbar-width:auto]! [&::-webkit-scrollbar]:block!',
    className,
  )}
  {...restProps}
>
  <!-- (The field's aria-controls and aria-activedescendant come from the viewport: without one, a
       screen reader isn't told which result the arrow keys are on.) -->
  <CommandPrimitive.Viewport>{@render children?.()}</CommandPrimitive.Viewport>
</CommandPrimitive.List>
