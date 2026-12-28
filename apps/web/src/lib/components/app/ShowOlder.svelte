<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import { TextButton } from '#lib/components/ui/text-button/index.js';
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
  <TextButton
    variant="older"
    disabled={loading}
    data-testid="show-older"
    onclick={() => {
      loading = true;
      void data.loadCold(spaceId, 'older').finally(() => (loading = false));
    }}
  >
    <ChevronDown class="size-4" />{m.done_show_older({ count })}
  </TextButton>
{/if}
