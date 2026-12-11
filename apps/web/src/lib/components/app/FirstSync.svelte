<script lang="ts">
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '#lib/components/ui/button/index.js';
  import { app } from '#lib/app.svelte.js';
  import { BRAND } from '#lib/brand.js';
  import { m, intlLocale } from '#lib/i18n.js';
  import { shownSync } from '#lib/sync-status.svelte.js';
  import SyncIcon from './SyncIcon.svelte';

  /**
   * This device's first sync (app.firstSync): until it's through, it stands in for the view,
   * centred in the pane, so a half-synced view (an empty Inbox, its +) doesn't show as if it were
   * all there. `still`: some of it has come (the lists are there).
   */
  let { still = false }: { still?: boolean } = $props();

  const shown = shownSync();
  /** The spinner's gradient: the brand's, as on the + button and the app icon */
  const uid = $props.id();
  const brand = `first-sync-${uid}`;
  const stuck = $derived(shown.current === 'offline' || shown.current === 'error');
  const count = $derived(
    app.pulled
      ? m.first_sync_count({
          count: app.pulled,
          shown: new Intl.NumberFormat(intlLocale()).format(app.pulled),
        })
      : '',
  );
</script>

<!-- The brand's gradient (MobileNav's + button, lib/brand.ts), for the spinner's arc: corner to
     corner of the arc's box, as --brand-gradient is on a box. -->
<svg class="absolute size-0" aria-hidden="true">
  <defs>
    <linearGradient id={brand} gradientUnits="objectBoundingBox" x1="0" y1="0" x2="1" y2="1">
      <stop offset={BRAND.fromStop / 100} class="[stop-color:var(--brand-from)]" />
      <stop offset="1" class="[stop-color:var(--brand-to)]" />
    </linearGradient>
  </defs>
</svg>

<div
  class="flex flex-1 flex-col items-center justify-center gap-3 px-6 pb-[10vh] text-center"
  role="status"
  data-testid="first-sync"
  data-state={shown.current}
>
  {#if stuck}
    <SyncIcon state={shown.current} class="size-8" />
    <p class="text-muted-foreground max-w-sm text-sm">
      {shown.current === 'offline' ? m.first_sync_offline() : m.first_sync_error()}
    </p>
    <Button variant="outline" size="sm" onclick={() => app.syncNow()}>
      {m.action_try_again()}
    </Button>
  {:else}
    {#if still}
      <p class="text-muted-foreground text-sm tabular-nums">
        {m.first_sync_still()}{count ? ` · ${count}` : ''}
      </p>
    {:else}
      <p class="text-row font-semibold">{m.first_sync_title()}</p>
      <p class="text-muted-foreground -mt-2 max-w-sm text-sm">{m.first_sync_desc()}</p>
      <!-- Always there (empty until the first page): the text above doesn't move when it fills. -->
      <p class="text-muted-foreground min-h-5 text-sm tabular-nums" data-testid="first-sync-count">
        {count}
      </p>
    {/if}
    <!-- Below the text, in its own row. -->
    <LoaderCircle
      class={still ? 'size-5 animate-spin' : 'size-8 animate-spin'}
      stroke="url(#{brand})"
      data-testid="first-sync-spinner"
    />
  {/if}
</div>
