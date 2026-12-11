<script lang="ts">
  import type { Snippet } from 'svelte';
  import SheetMenu from '../SheetMenu.svelte';
  import { menuSheet, setMenuSheet } from './context.js';

  /**
   * A dropdown menu's items (`menuParts('sheet')`) on a phone: in a `SheetMenu`, the app's bottom
   * sheet (swipe down, the shade and Back close it). Picking an item closes it, and the sheets it
   * was opened from (a submenu's).
   */
  let {
    open = $bindable(false),
    title,
    testid,
    sheet = false,
    children,
    onclosed,
  }: {
    open: boolean;
    title: string;
    testid?: string;
    /** Always a sheet (SheetMenu's) */
    sheet?: boolean;
    children: Snippet;
    /** Once it's out of sight after closing */
    onclosed?: () => void;
  } = $props();

  const parent = menuSheet();
  setMenuSheet({
    close: () => {
      open = false;
      parent?.close();
    },
  });
</script>

<SheetMenu bind:open {title} {testid} {sheet} {onclosed}>
  <!-- Closed while it fades out, as bits-ui's menus: Escape then closes what's under it. -->
  <div role="menu" aria-label={title} class="contents" data-state={open ? 'open' : 'closed'}>
    {@render children()}
  </div>
</SheetMenu>
