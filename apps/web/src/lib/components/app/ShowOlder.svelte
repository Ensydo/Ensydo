<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Below completed tasks: the ones completed more than 7 days ago aren't read at start (cold,
   * lib/workspace/data); this reads them in, a list's or all.
   */
  let { spaceId = '' }: { /** The list's; '' for all lists */ spaceId?: string } = $props();

  const { data } = getWorkspace();
  const count = $derived(data.olderCount(spaceId));
  let loading = $state(false);
</script>

{#if count}
  <button
    type="button"
    class="text-muted-foreground hover:text-foreground flex h-control-lg items-center gap-2 rounded-md px-2 text-meta font-semibold disabled:opacity-50"
    disabled={loading}
    data-testid="show-older"
    onclick={() => {
      loading = true;
      void data.loadCold(spaceId, 'older').finally(() => (loading = false));
    }}
  >
    <ChevronDown class="size-4" />{m.done_show_older({ count })}
  </button>
{/if}
