<script lang="ts">
  import { closeOnOutside } from '#lib/back.svelte.js';
  import { actionLabel } from '#lib/telemetry-span.js';
  import { ContextMenu as ContextMenuPrimitive } from 'bits-ui';

  let { open = $bindable(false), ...restProps }: ContextMenuPrimitive.RootProps = $props();
  // A notification opening something closes it (lib/back.svelte.ts).
  closeOnOutside(
    () => open,
    () => {
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<ContextMenuPrimitive.Root
  bind:open
  {...restProps}
  onOpenChange={(o) => {
    if (o) actionLabel('menu');
    restProps.onOpenChange?.(o);
  }}
/>
