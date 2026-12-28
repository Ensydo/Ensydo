<script lang="ts">
  import { Slider } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  /**
   * The thumb of a slider over colours, in the picked one (`color`, its class), and its lens: a drop
   * of it above the thumb, clear of the finger
   */
  let { index = 0, color }: { index?: number; color: string } = $props();
</script>

<Slider.Thumb
  {index}
  class={cn(
    'focus-ring block size-7 rounded-full border-[3px] border-white shadow-[0_1px_4px_rgb(0_0_0/0.4)]',
    'relative',
    color,
  )}
>
  <span
    class={cn(
      'pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 size-10 -translate-x-1/2 rotate-45 rounded-full rounded-br-none border-[3px] border-white shadow-[0_1px_6px_rgb(0_0_0/0.35)]',
      color,
    )}
    data-testid="color-lens"
  ></span>
</Slider.Thumb>
