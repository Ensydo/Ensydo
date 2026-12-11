<script lang="ts">
  import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
  import { menuParts, type MenuKind } from './menu-sheet/index.js';
  import { m } from '#lib/i18n.js';
  import { openInNewTab } from '#lib/link.js';
  import { isNative } from '#lib/native/platform.js';

  /**
   * Open in new tab, at the top of a sidebar item's menu: the right-click there opens ours, not
   * the browser's, which has it. Not in the Android app (no tabs).
   */
  let {
    href,
    menu,
    line = false,
  }: { href: string | undefined; menu: MenuKind; /** A line after it */ line?: boolean } = $props();

  const Item = $derived(menuParts(menu).Item);
  const Separator = $derived(menuParts(menu).Separator);
</script>

{#if href && !isNative}
  <Item onSelect={() => openInNewTab(href)} data-testid="open-new-tab">
    <SquareArrowOutUpRight />
    {m.open_new_tab()}
  </Item>
  {#if line}<Separator />{/if}
{/if}
