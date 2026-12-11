<script lang="ts">
  import { Button, type ButtonProps } from '#lib/components/ui/button/index.js';
  import { tick } from '#lib/haptics.js';
  import { BTN } from './look.js';

  /** A full-width button of the screens before the app (look.ts sizes). */
  let { class: className, variant = 'default', children, ...rest }: ButtonProps = $props();
</script>

<!-- The main button ticks under the finger. -->
<Button
  {...rest}
  {variant}
  onpointerdown={(e) => {
    if (variant === 'default' && e.pointerType === 'touch' && !rest.disabled) tick();
    (rest.onpointerdown as ((e: PointerEvent) => void) | null | undefined)?.(e);
  }}
  class={[BTN, variant === 'ghost' && 'text-muted-foreground', className]}
  >{@render children?.()}</Button
>
