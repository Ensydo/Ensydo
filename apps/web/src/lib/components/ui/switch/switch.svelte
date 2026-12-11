<script lang="ts">
  import { Switch as SwitchPrimitive } from 'bits-ui';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    checked = $bindable(false),
    size = 'default',
    ...restProps
  }: WithoutChildrenOrChild<SwitchPrimitive.RootProps> & {
    size?: 'sm' | 'default';
  } = $props();
</script>

<SwitchPrimitive.Root
  bind:ref
  bind:checked
  data-slot="switch"
  data-size={size}
  class={cn(
    'data-checked:bg-primary data-unchecked:bg-input focus-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 dark:data-unchecked:bg-input/80 shrink-0 rounded-full border border-transparent aria-invalid:ring-3 p-px data-[size=default]:h-[20px] data-[size=default]:w-[34px] data-[size=sm]:h-[16px] data-[size=sm]:w-[26px] peer group/switch relative inline-flex items-center transition-[color,background-color,border-color,box-shadow,opacity] outline-none after:absolute after:-inset-x-3 after:-inset-y-2 data-disabled:cursor-not-allowed data-disabled:opacity-50',
    className,
  )}
  {...restProps}
>
  <!-- Sizes in px: the app's root is 17 px, so rem sizes made the knob (size-4, 17 px) as tall as
       the track and pushed it past its end (no track showed around it). Now a 2 px ring of track
       (1 px border + 1 px padding) all round, and a soft shadow so the knob shows on a light
       track. -->
  <!-- The knob slides by its margin, not a transform: a transformed knob got a layer of its own,
       snapped to whole pixels apart from the track, so at a row's fractional height it sat up to
       1 px above or below the middle. Margin follows RTL by itself. -->
  <!-- The thumb's colour by value, not by `bg-background`: glass surfaces (dialogs, the task
       panel) clear that class inside them, and the knob vanished with it (HC2zP2Qf). -->
  <SwitchPrimitive.Thumb
    data-slot="switch-thumb"
    class={cn(
      'bg-(--background) dark:data-unchecked:bg-foreground dark:data-checked:bg-primary-foreground rounded-full shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_1px_2px_rgb(0_0_0/0.22)] group-data-[size=default]/switch:size-[16px] group-data-[size=sm]/switch:size-[12px] group-data-[size=default]/switch:data-checked:ms-[14px] group-data-[size=sm]/switch:data-checked:ms-[10px] data-unchecked:ms-0 pointer-events-none block ring-0 transition-[margin-inline-start]',
    )}
  />
</SwitchPrimitive.Root>
