<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import * as SidebarUI from '#lib/components/ui/sidebar/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * Between a phone's width and the desktop's (640–767 px, a phone on its side): the button that
   * opens the sidebar's drawer, first in every view's header (PageHeader, the calendar's), with a
   * dot while an invitation waits there. Phones have the bar's Places instead (MobileNav).
   */
  let { class: className }: { class?: string } = $props();
</script>

<span class={cn('relative hidden sm:flex md:hidden', className)} data-sidebar-button>
  <SidebarUI.Trigger size="icon-bar" aria-label={m.open_menu()} />
  {#if app.invitations.length}
    <!-- An invitation waits in the sidebar too (vC9O7W9Q). -->
    <span
      class="bg-primary pointer-events-none absolute top-1.5 right-1.5 size-2.5 rounded-full max-sm:top-2 max-sm:right-2"
      data-testid="sidebar-dot"
    ></span>
  {/if}
</span>
