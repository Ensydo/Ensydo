<script lang="ts">
  import { Calendar as CalendarPrimitive } from 'bits-ui';
  import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
  import { buttonVariants, type ButtonVariant } from '#lib/components/ui/button/index.js';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    children,
    variant = 'ghost',
    size,
    ...restProps
  }: CalendarPrimitive.PrevButtonProps & {
    variant?: ButtonVariant;
    /** Round and quiet beside the month, in the When sheet (`lg`: on a phone) */
    size?: 'sm' | 'lg';
  } = $props();

  const look = $derived(
    cn(
      size && 'text-muted-foreground size-8 rounded-pill [&_svg]:size-4',
      size === 'lg' && 'size-9 [&_svg]:size-4.5',
      className,
    ),
  );
</script>

{#snippet Fallback()}
  <ChevronLeftIcon class={cn('cn-rtl-flip size-4', look)} />
{/snippet}

<CalendarPrimitive.PrevButton
  bind:ref
  class={cn(
    buttonVariants({ variant }),
    'size-(--cell-size) bg-transparent p-0 select-none disabled:opacity-50',
    'rtl:rotate-180',
    look,
  )}
  {...restProps}
>
  {#if children}
    {@render children?.()}
  {:else}
    {@render Fallback()}
  {/if}
</CalendarPrimitive.PrevButton>
