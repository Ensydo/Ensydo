<script lang="ts">
  import { closeOnOutside } from '#lib/back.svelte.js';
  import { Popover as PopoverPrimitive } from 'bits-ui';

  let { open = $bindable(false), ...restProps }: PopoverPrimitive.RootProps = $props();
  // A notification opening something closes it (lib/back.svelte.ts).
  closeOnOutside(
    () => open,
    () => {
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<PopoverPrimitive.Root bind:open {...restProps} />
