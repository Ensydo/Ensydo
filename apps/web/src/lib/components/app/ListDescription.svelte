<script lang="ts">
  import { onMount } from 'svelte';
  import type { List, SavedFilter } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListNotes from './ListNotes.svelte';

  /**
   * A list's description, or a saved filter's (GiCPzQ4c): saved on it, and focusable from its
   * menu.
   */
  const { list, filter }: { list?: List; filter?: SavedFilter } = $props();
  const { data, shell, lists } = getWorkspace();

  let notes = $state<ListNotes | null>(null);

  onMount(() => {
    const focus = () => void notes?.focus();
    shell.focusListDescription = focus;
    return () => {
      if (shell.focusListDescription === focus) shell.focusListDescription = null;
    };
  });
</script>

{#key list?.id ?? filter?.id}
  <ListNotes
    bind:this={notes}
    value={(list ? list.description : filter?.description) ?? ''}
    hideEmpty={shell.phone}
    merges={!!list}
    onsave={(description, was) => {
      if (list) {
        const id = list.id;
        void data.updateList(id, { description }, was);
      } else if (filter) lists.describeFilter(filter.id, description);
    }}
  />
{/key}
