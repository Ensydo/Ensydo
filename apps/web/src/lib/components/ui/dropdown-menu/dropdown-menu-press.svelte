<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { keepFocus } from './keep-focus.js';

  /**
   * A button in a menu that isn't one of its rows (the account menu's Sync now) as an item of the
   * menu: the arrow keys reach it and a screen reader counts it. It keeps its own look: spread
   * `props` on it. The menu stays open.
   */
  let {
    onSelect,
    child,
  }: { onSelect: () => void; child: Snippet<[{ props: Record<string, unknown> }]> } = $props();
</script>

<DropdownMenuPrimitive.Item
  closeOnSelect={false}
  {onSelect}
  onpointerleave={(e) => keepFocus(e.currentTarget)}
  {child}
/>
